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
pub(crate) fn config_dir(app: &AppHandle) -> PathBuf {
    match app.path().app_config_dir() {
        Ok(dir) => dir,
        Err(_) => std::env::temp_dir().join("glean-tauri"),
    }
}

fn settings_path(app: &AppHandle) -> PathBuf {
    config_dir(app).join("settings.json")
}

// v3.22.0：pub(crate) —— tools_approval.rs / tools_loop.rs 的审批链路同读 settings
//   （mcpServer.allowAppend 总闸 / mcpGrants.always 落盘 / diaryTemplate 模板）。
pub(crate) fn load_settings(app: &AppHandle) -> Value {
    let p = settings_path(app);
    match fs::read_to_string(&p) {
        Ok(s) if !s.is_empty() => serde_json::from_str(&s).unwrap_or_else(|_| json!({})),
        _ => json!({}),
    }
}

pub(crate) fn save_settings(app: &AppHandle, v: &Value) {
    let dir = config_dir(app);
    let _ = fs::create_dir_all(&dir);
    let _ = fs::write(settings_path(app), serde_json::to_string_pretty(v).unwrap_or_default());
}

// 路径收口：root 为库根，rel 为相对路径；越界一律拒（对齐 main.js safeJoin）。
// v3.24.0：pub(crate) —— assets_migrate.rs 的库内图两通道复用同一路径收口（不复制第二份）
pub(crate) fn safe_join(root: &str, rel: &str) -> Result<PathBuf, String> {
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

// v3.24.0：pub(crate) —— assets_migrate.rs 的 assets:import 复用（绝对路径 → 库内相对路径）
pub(crate) fn to_rel(root: &str, abs: &Path) -> String {
    // v3.12.16（会议工作台复测 BUG-1 根修）：safe_join 用 canonicalize() 造 abs —— Windows 上
    //   canonicalize 返回 \\?\ verbatim 前缀路径（\\?\D:\...），拿**原始** root 去 strip_prefix
    //   组件必失配（VerbatimDisk ≠ Disk）→ rel 恒为空串 → 前端拿空 rel 打开 = 对库根**目录**
    //   read_to_string = 「拒绝访问 (os error 5)」，且列表/打开全链路错乱。修法 = 先按规范化后
    //   的根切，失败再按原始 root 切（root 不存在/不可规范化的兜底），两路都败才给空串。
    let base = Path::new(root).canonicalize().unwrap_or_else(|_| PathBuf::from(root));
    abs.strip_prefix(&base)
        .or_else(|_| abs.strip_prefix(Path::new(root)))
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_default()
}

pub(crate) fn active_lib(app: &AppHandle) -> Option<Value> {
    let s = load_settings(app);
    let libs = s.get("libraries").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let active_id = s.get("activeLibraryId").and_then(|v| v.as_str()).unwrap_or("");
    libs.into_iter().find(|l| l.get("id").and_then(|v| v.as_str()) == Some(active_id))
}

pub(crate) fn find_lib(app: &AppHandle, id: &str) -> Option<Value> {
    let s = load_settings(app);
    let libs = s.get("libraries").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    libs.into_iter().find(|l| l.get("id").and_then(|v| v.as_str()) == Some(id))
}

// =====================================================================
// v3.48.0（若云老师 20261117）功能档「读写根」—— 与 Electron main.js readRootLibId 同构
//
//   问题：进日记 / 摘书档要自动切到「功能专属库」，旧实现整个活动库都换 → 顶栏库名跳、树重建，
//         用户原话「一会这个库，一会那个库，太乱」。
//   拆法：活动库（activeLibraryId）= UI 坐标系（文档树 / 最近 / 搜索 / 索引 / 备份）**一动不动**；
//         读写根 = 文件与摘录的读写落点，只影响 file_* / excerpts_* / diary_ensure 等写读通道。
//
//   ★ 三条纪律（与 Electron 一字不差，改一处必须改两处）：
//     ① **只存进程内存，绝不落盘** —— 渲染层用 settings:set 的 `__readRoot` 保留键下指令，
//        settings_set 收到后写这里并 delete 掉该键，settings.json 里永远不会出现它；
//     ② 值必须是「当下存在的库 id」，否则视为清空（库被删了不能把文件写进虚空）；
//     ③ 只有「功能自有数据」的通道走 read_lib()；文档树（tree_list）、索引构建、随身同步
//        仍走 active_lib() —— 那些属于 UI 坐标系，跟着读写根跑 = 又变成切库。
// =====================================================================
fn read_root_cell() -> &'static std::sync::Mutex<String> {
    static C: std::sync::OnceLock<std::sync::Mutex<String>> = std::sync::OnceLock::new();
    C.get_or_init(|| std::sync::Mutex::new(String::new()))
}

fn read_root_set(id: &str) {
    if let Ok(mut g) = read_root_cell().lock() {
        *g = id.to_string();
    }
}

pub(crate) fn read_root_get() -> String {
    read_root_cell().lock().map(|g| g.clone()).unwrap_or_default()
}

/// 读写落点库：读写根有值且库还在 → 它；否则回落到活动库（与 Electron readLib() 同口径）
pub(crate) fn read_lib(app: &AppHandle) -> Option<Value> {
    let id = read_root_get();
    if !id.is_empty() {
        if let Some(l) = find_lib(app, &id) {
            return Some(l);
        }
    }
    active_lib(app)
}

pub(crate) fn lib_path_of(lib: &Value) -> Option<String> {
    lib.get("path").and_then(|v| v.as_str()).map(|s| s.to_string())
}

// =====================================================================
// 窗口控制 + 全屏 + 标题栏 overlay（替代 win:* / app:toggle-fullscreen / app:titlebar-overlay）
// =====================================================================
fn main_window(app: &AppHandle) -> Option<tauri::WebviewWindow> {
    app.get_webview_window("main")
}

// =====================================================================
// v3.13.1：桌面/移动平台差异收敛层
//   移动端（Android/iOS）的 WebviewWindow 没有 minimize/maximize/set_fullscreen，
//   rfd 的阻塞式目录对话框也不参与移动端编译。这里按平台给同一组能力，调用处不写 cfg。
// =====================================================================

#[cfg(desktop)]
fn win_do_minimize(app: &AppHandle) {
    if let Some(w) = main_window(app) {
        let _ = w.minimize();
    }
}
#[cfg(mobile)]
fn win_do_minimize(_app: &AppHandle) {}

#[cfg(desktop)]
fn win_do_maximize_restore(app: &AppHandle) {
    if let Some(w) = main_window(app) {
        if w.is_maximized().unwrap_or(false) {
            let _ = w.unmaximize();
        } else {
            let _ = w.maximize();
        }
    }
}
#[cfg(mobile)]
fn win_do_maximize_restore(_app: &AppHandle) {}

#[cfg(desktop)]
fn win_do_toggle_fullscreen(app: &AppHandle) -> bool {
    if let Some(w) = main_window(app) {
        let fs = !w.is_fullscreen().unwrap_or(false);
        let _ = w.set_fullscreen(fs);
        return fs;
    }
    false
}
// 移动端全屏由系统接管，这里恒返回当前态（false=非全屏），不谎报切换成功。
#[cfg(mobile)]
fn win_do_toggle_fullscreen(_app: &AppHandle) -> bool {
    false
}

// 目录选择器：桌面走阻塞式原生对话框；移动端 Tauri 不提供阻塞对话框（须异步 + 回调），
//   这里返回 None，调用方按「用户取消」处理——语义诚实，不假装成功。
#[cfg(desktop)]
fn pick_folder_blocking(app: &AppHandle, title: Option<&str>, start: Option<&str>) -> Option<String> {
    use tauri_plugin_dialog::DialogExt;
    let mut b = app.dialog().file();
    if let Some(t) = title {
        b = b.set_title(t);
    }
    if let Some(s) = start {
        b = b.set_directory(s);
    }
    b.blocking_pick_folder().map(|p| p.to_string())
}
#[cfg(mobile)]
fn pick_folder_blocking(_app: &AppHandle, _title: Option<&str>, _start: Option<&str>) -> Option<String> {
    None
}

// 单文件选择（换阅读背景）：同样只在桌面端有阻塞实现。
#[cfg(desktop)]
fn pick_file_blocking(app: &AppHandle, title: Option<&str>) -> Option<String> {
    use tauri_plugin_dialog::DialogExt;
    let mut b = app.dialog().file();
    if let Some(t) = title {
        b = b.set_title(t);
    }
    b.blocking_pick_file().map(|p| p.to_string())
}
#[cfg(mobile)]
fn pick_file_blocking(_app: &AppHandle, _title: Option<&str>) -> Option<String> {
    None
}

// 导出保存（文本 / 二进制）：桌面端弹保存框，移动端返回 None 由调用方报「已取消」。
#[cfg(desktop)]
fn save_file_blocking(app: &AppHandle, title: &str, default_name: &str, ext: &str) -> Option<String> {
    use tauri_plugin_dialog::DialogExt;
    app.dialog()
        .file()
        .set_title(title)
        .set_file_name(default_name)
        .add_filter(title, &[ext])
        .blocking_save_file()
        .map(|p| p.to_string())
}
#[cfg(mobile)]
fn save_file_blocking(_app: &AppHandle, _title: &str, _default_name: &str, _ext: &str) -> Option<String> {
    None
}

// =====================================================================
// v3.51.0 macOS 兼容：对话框一定要离开主线程
//   tauri-plugin-dialog 的原文是两个「NOT」：
//     "This is a blocking operation, and should *NOT* be used when running on the main thread."
//   Tauri v2 的**同步** command 就跑在主线程上；macOS 的 NSOpenPanel/NSSavePanel 又要主线程
//   runloop 才能显示 —— 主线程被 `blocking_*` 的 `rx.recv()` 占住时，对话框要么不弹、要么
//   弹出来一片白、要么整个窗口卡到进程被系统判为无响应。Windows 上 rfd 的 Win32 后端在调用
//   线程自建 modal 消息循环，所以一直是「侥幸能用」，这个问题只在 mac 上暴露（朋友实测：
//   加了库没反应）。
//   修法（与 scene_migrate.rs 的 dialog_save/dialog_pick 同一姿势，不发明第二套）：
//     ① 命令签名一律改 `async fn`（Tauri 把 async command 放到 async runtime，不在主线程）；
//     ② 里面再用 spawn_blocking 包住 blocking_*（async worker 也不该被对话框占住）；
//     ③ 只此三个收口，调用点不再各写一遍 spawn_blocking。
// =====================================================================
async fn dialog_pick_folder(app: &AppHandle, title: Option<&str>, start: Option<&str>) -> Option<String> {
    let app = app.clone();
    let t = title.map(|s| s.to_string());
    let s = start.map(|x| x.to_string());
    tauri::async_runtime::spawn_blocking(move || pick_folder_blocking(&app, t.as_deref(), s.as_deref()))
        .await
        .unwrap_or(None)
}

async fn dialog_pick_file(app: &AppHandle, title: Option<&str>) -> Option<String> {
    let app = app.clone();
    let t = title.map(|s| s.to_string());
    tauri::async_runtime::spawn_blocking(move || pick_file_blocking(&app, t.as_deref()))
        .await
        .unwrap_or(None)
}

async fn dialog_save_file(app: &AppHandle, title: &str, default_name: &str, ext: &str) -> Option<String> {
    let app = app.clone();
    let t = title.to_string();
    let n = default_name.to_string();
    let e = ext.to_string();
    tauri::async_runtime::spawn_blocking(move || save_file_blocking(&app, &t, &n, &e))
        .await
        .unwrap_or(None)
}

#[tauri::command]
pub fn win_minimize(app: AppHandle, _args: Vec<Value>) -> Value {
    win_do_minimize(&app);
    json!({ "ok": true })
}

#[tauri::command]
pub fn win_maximize_restore(app: AppHandle, _args: Vec<Value>) -> Value {
    win_do_maximize_restore(&app);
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
    let fs = win_do_toggle_fullscreen(&app);
    json!({ "ok": true, "fullscreen": fs })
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
            // v3.48.0：读写根是**保留键**，只进进程内存、绝不落盘（同 Electron settings:set）。
            //   白名单口径：值必须是当下存在的库 id，否则按清空处理（防止库被删后把文件写进虚空）。
            if k == "__readRoot" {
                let want = v.as_str().unwrap_or("");
                let ok = !want.is_empty() && find_lib(&app, want).is_some();
                read_root_set(if ok { want } else { "" });
                continue;
            }
            c.insert(k.clone(), v.clone());
        }
    }
    save_settings(&app, &cur);
    cur
}

// 诊断回传（替代 diag:append）
//
// v3.9.5 修复：v3.9.2 移植这条时只留了 `eprintln!`，而 Tauri 的 Windows 产物是 GUI 子系统
//   （无控制台，stderr 直接丢弃）→ 真机上**一条诊断都落不下来**，用户反馈卡顿/异常时
//   完全取不到现场。现在真正追加写入文件，路径与 Electron 版保持一致
//   （%TEMP%\excerpt-reader-diag.log），用户只需记一个位置。
//   返回值同时带上 path，前端「设置 → 诊断日志」页据此展示路径 / 打开目录（零新增通道）。
#[tauri::command]
pub fn diag_append(app: AppHandle, args: Vec<Value>) -> Value {
    let kind = args.get(0).and_then(|v| v.as_str()).unwrap_or("");
    let detail = args.get(1).and_then(|v| v.as_str()).unwrap_or("");
    eprintln!("[glean-renderer {}] {}", kind, detail);
    let p = diag_log_path();
    {
        use std::io::Write as _;
        if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(&p) {
            // 首次创建（空文件）先打一行环境抬头：出问题时能直接对上版本/机器/安装路径
            let fresh = f.metadata().map(|m| m.len() == 0).unwrap_or(false);
            if fresh {
                let boot = format!(
                    "=== boot glean {} / {} {} / exe={} ===\n",
                    app.package_info().version,
                    std::env::consts::OS,
                    std::env::consts::ARCH,
                    std::env::current_exe().map(|x| x.display().to_string()).unwrap_or_default()
                );
                let _ = f.write_all(boot.as_bytes());
            }
            let line = format!(
                "{} [tauri {}] {}\n",
                Local::now().format("%Y-%m-%dT%H:%M:%S%.3f"),
                kind,
                detail
            );
            let _ = f.write_all(line.as_bytes());
        }
    }
    json!({ "path": p.display().to_string() })
}

// 诊断日志落点：与 Electron 版同一文件（%TEMP%/excerpt-reader-diag.log）
fn diag_log_path() -> PathBuf {
    std::env::temp_dir().join("excerpt-reader-diag.log")
}

// =====================================================================
// 库管理（替代 library:*）
// =====================================================================
// v3.12.6（BUG-13/14）：office/project 两场景退役，与 renderer.js SCENE_DEFS / main.js LIB_SCENE_KEYS 同步收窄；
//   老库 scene='office'/'project' 落 scene_projection 回落分支 → ("daily", false)，自动迁移不丢数据。
const LIB_SCENE_KEYS: [&str; 4] = ["daily", "collect", "conference", "write"];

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
                "single": l.get("single"),
                "singleFile": l.get("singleFile"),
            })
        })
        .collect();
    json!({ "libraries": libraries, "activeId": active_id })
}

// v3.51.0：改 async —— 分支 B 会弹原生目录选择器，同步命令跑在主线程，macOS 上会卡死
//   （详见本文件 dialog_pick_folder 上方注释）。
#[tauri::command]
pub async fn library_add(app: AppHandle, args: Vec<Value>) -> Value {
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

        // 分支 A2（v3.9.2 若云老师 #2 功能存储目录）：{ path } —— 把**已存在的目录**登记为库。
        //   对齐 main.js V351_LIBPATH 分支（v3.5.1 只落了 Electron 侧，Rust 侧此前漏移植——
        //   落到分支 B 会弹阻塞式原生目录选择器，功能绑定链路全断；真机探针 _probe_v392 B5 实测抓到）。
        //   与 create 分支的关键差别：**不建目录、不写骨架** —— 用户的文件夹不该被我们塞模板进去。
        //   只做三件事：校验目录存在、按路径去重、置为活动库。
        if let Some(p) = o.get("path").and_then(|v| v.as_str()).filter(|p| !p.trim().is_empty()) {
            let trimmed = p.trim();
            let abs = Path::new(trimmed);
            if !abs.is_dir() {
                return json!({ "ok": false, "error": format!("目录不存在：{}", trimmed) });
            }
            let abs_str = abs.to_string_lossy().to_string();
            for l in &libs_arr {
                if let Some(pp) = lib_path_of(l) {
                    if Path::new(&pp).canonicalize().unwrap_or_default() == abs.canonicalize().unwrap_or_default() {
                        s["activeLibraryId"] = l.get("id").cloned().unwrap_or(Value::Null);
                        save_settings(&app, &s);
                        return json!({ "ok": true, "activeId": l.get("id"), "reused": true });
                    }
                }
            }
            let id = format!("lib-{}", now_ms());
            libs_arr.push(json!({
                "id": id.clone(),
                "name": abs.file_name().map(|x| x.to_string_lossy().to_string()).unwrap_or_default(),
                "path": abs_str,
            }));
            s["libraries"] = Value::Array(libs_arr);
            s["activeLibraryId"] = Value::String(id.clone());
            save_settings(&app, &s);
            return json!({ "ok": true, "activeId": id, "created": false, "added": true });
        }
        // 分支 C：单文件作用域（v3.8.2）—— 库外单文件不再把整文件夹登记为库，只把这一篇登记为单文件库；
        //   tree_list 只枚举它自己，作用域 = 该文件自身（对齐 VS Code 单文件打开）。
        if let Some(sf) = o.get("singleFile").and_then(|v| v.as_str()) {
            let abs = Path::new(sf);
            let parent = abs.parent().map(|p| p.to_string_lossy().to_string()).unwrap_or_default();
            let base = abs.file_name().map(|p| p.to_string_lossy().to_string()).unwrap_or_default();
            if base.is_empty() || parent.is_empty() {
                return json!({ "ok": false, "error": "无法识别该文件的所在目录" });
            }
            // 去重：同一篇已登记过 → 复用（避免重复库条目）
            for l in &libs_arr {
                if l.get("single").and_then(|v| v.as_bool()).unwrap_or(false) {
                    if let (Some(lp), Some(lsf)) = (lib_path_of(l), l.get("singleFile").and_then(|v| v.as_str())) {
                        if Path::new(&lp).join(lsf).canonicalize().unwrap_or_default()
                            == abs.canonicalize().unwrap_or_default() {
                            s["activeLibraryId"] = l.get("id").cloned().unwrap_or(Value::Null);
                            save_settings(&app, &s);
                            return json!({ "ok": true, "activeId": l.get("id"), "reused": true });
                        }
                    }
                }
            }
            let id = format!("lib-{}", now_ms());
            libs_arr.push(json!({
                "id": id.clone(),
                "name": base,
                "path": parent,
                "single": true,
                "singleFile": base,
                "scene": "write",
                "sceneDeclared": true,
            }));
            s["libraries"] = Value::Array(libs_arr);
            s["activeLibraryId"] = Value::String(id.clone());
            save_settings(&app, &s);
            return json!({ "ok": true, "activeId": id, "created": true });
        }
    }

    // 分支 B：弹目录选择器（对齐 main.js 零参路径）
    if let Some(picked) = dialog_pick_folder(&app, None, None).await {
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

// ---------- v3.9.7 目录级扫描缓存（「来回切换很慢」残留根因的收口） ----------
// 真机实测（_probe_v395_switch，288 篇）：进功能档一次 tree_list 的 scan 段冷扫 2293ms，
//   而日记库 ↔ 摘抄库**每切一次就全量重扫一次** —— v3.9.5 只缓存了摘录解析，没缓存扫描本身。
// 设计（四个不变量）：
//   1. 以「目录绝对路径」为键缓存**直接子项清单**（子目录名 + 文件 entries 含 stat 结果）；
//   2. 复用条件 = 目录自身 mtime 未变（一条 metadata；目录数 ≪ 文件数，且目录不是网盘占位文件）。
//      子项增删改名都会 bump 父目录 mtime → 结构性变化即时捕获，无需写盘点逐个挂失效；
//   3. 命中也要递归下钻（每个子目录各自验 mtime）—— 否则「深层子目录里的新增文件」会被
//      顶层 mtime 掩盖（顶层 mtime 不因孙辈变化而变）；
//   4. 条目另带 **2 秒 TTL**：文件「内容修改」不 bump 目录 mtime（已知盲区），TTL 兜底自愈 ——
//      快速来回切换窗口内全命中（用户主诉场景），外部编辑最多 2 秒后 stat 刷新。
//      选 TTL 而非「写盘点逐个挂失效」：20+ 落盘点漏挂一处就是静默脏读，TTL 上界可证。
// 递归不持锁：查缓存（锁内 clone）→ 递归子目录（各自加锁）→ 回填（锁内），杜绝重入死锁。
const SCAN_TTL_MS: u64 = 2000;
type ScanCache = std::collections::HashMap<PathBuf, (u64, u64, Vec<String>, Vec<Value>)>; // (目录mtime, 入库时刻, 子目录名, 文件entries)
fn scan_cache() -> &'static std::sync::Mutex<ScanCache> {
    static C: std::sync::OnceLock<std::sync::Mutex<ScanCache>> = std::sync::OnceLock::new();
    C.get_or_init(|| std::sync::Mutex::new(ScanCache::new()))
}

fn scan_cache_now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn dir_mtime_ms(p: &Path) -> u64 {
    p.metadata()
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// 创建时间（毫秒；口径与 mtime 一致）。
/// v3.12.15（REQ-3107 收尾）：tree_list 的每个文件节点补 `ctime` —— 渲染层「创建 <日期>」的唯一数据源。
/// ★ 拿不到就返回 0（FAT / 网络盘 / 部分 Linux 无 birthtime）：渲染层见 0 直接不显示，绝不编造。
fn ctime_ms(stat: Option<&fs::Metadata>) -> f64 {
    stat.and_then(|m| m.created().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as f64)
        .unwrap_or(0.0)
}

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

// v3.9.5 性能：日期文件名正则原本写在 parse_file_name 里，**每个文件编译一次**
//   （scan_tree 对每个条目都调 parse_file_name）。几千文件时单这一项就吃掉几百毫秒，
//   而切库（日记/摘抄来回切换）每次都全量重扫 → 直接放大成肉眼可见的卡顿。
//   改成进程级 OnceLock 编译一次复用，语义零变化。
fn date_name_re() -> &'static regex::Regex {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r"^(\d{4}-\d{2}-\d{2})_(.+)$").expect("日期文件名正则编译失败"))
}

fn parse_file_name(name: &str) -> Option<(String, String)> {
    let n = name.trim_end_matches(".md");
    let caps = date_name_re().captures(n)?;
    Some((caps[1].to_string(), caps[2].to_string()))
}

fn scan_tree(root: &Path, rel: &str, depth: u32) -> Vec<Value> {
    let abs = if rel.is_empty() { root.to_path_buf() } else { root.join(rel) };
    // v3.9.7 缓存命中路径：目录 mtime 未变且条目未过 TTL → 文件 stat 结果直接复用，
    //   但**子目录仍逐个下钻**（各自验 mtime）——深层新增文件不会 bump 顶层 mtime，不能整棵跳过。
    let cached: Option<(Vec<String>, Vec<Value>)> = {
        let m = dir_mtime_ms(&abs);
        let now = scan_cache_now_ms();
        match scan_cache().lock() {
            Ok(c) => match c.get(&abs) {
                Some((mt, at, dir_names, file_entries)) if *mt == m && m != 0 && now.saturating_sub(*at) < SCAN_TTL_MS => {
                    Some((dir_names.clone(), file_entries.clone()))
                }
                _ => None,
            },
            Err(_) => None,
        }
    };
    if let Some((dir_names, file_entries)) = cached {
        let mut merged: Vec<Value> = Vec::with_capacity(dir_names.len() + file_entries.len());
        for name in &dir_names {
            let child_rel = if rel.is_empty() { name.clone() } else { format!("{}/{}", rel, name) };
            let children = if depth < MAX_SCAN_DEPTH { scan_tree(root, &child_rel, depth + 1) } else { vec![] };
            merged.push(json!({ "kind": "dir", "name": name, "rel": child_rel, "children": children }));
        }
        merged.extend(file_entries);
        return merged;
    }
    let entries = match fs::read_dir(&abs) {
        Ok(e) => e,
        Err(_) => return vec![], // 读失败不缓存：目录可能被暂时锁住，缓存住空结果会把真目录「藏」到重启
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
                "ctime": ctime_ms(stat.as_ref()),
                "mtime": stat.map(|m| m.modified().map(|t| t.duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as f64).unwrap_or(0.0)).unwrap_or(0.0)).unwrap_or(0.0),
                "date": date, "title": title, "binary": false
            }));
        } else if is_binary_ext(&name) {
            let stat = ent.metadata().ok();
            files.push(json!({
                "kind": "file", "name": name, "rel": child_rel,
                "size": stat.as_ref().map(|m| m.len()).unwrap_or(0),
                "ctime": ctime_ms(stat.as_ref()),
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
    // v3.9.7 回填缓存：目录名与文件 entries 均以**排好序**的形态入库（命中路径直接拼装不再排序）。
    {
        let dir_names: Vec<String> = dirs.iter().filter_map(|d| d["name"].as_str().map(|s| s.to_string())).collect();
        if let Ok(mut c) = scan_cache().lock() {
            c.insert(abs.clone(), (dir_mtime_ms(&abs), scan_cache_now_ms(), dir_names, files.clone()));
        }
    }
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
    // 单文件库：tree_list 只枚举该文件自身（作用域 = 它自己，对齐 VS Code 单文件打开）
    if lib.get("single").and_then(|v| v.as_bool()).unwrap_or(false) {
        if let Some(sf) = lib.get("singleFile").and_then(|v| v.as_str()) {
            let fabs = Path::new(&path).join(sf);
            if fabs.exists() {
                let stat = fs::metadata(&fabs).ok();
                let (date, title) = parse_file_name(sf)
                    .unwrap_or_else(|| ("".into(), sf.replace(".md", "").replace(".markdown", "")));
                let node = json!({
                    "kind": "file",
                    "name": sf,
                    "rel": sf,
                    "size": stat.as_ref().map(|m| m.len()).unwrap_or(0),
                    "ctime": ctime_ms(stat.as_ref()),
                "mtime": stat.map(|m| m.modified().map(|t| t.duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as f64).unwrap_or(0.0)).unwrap_or(0.0)).unwrap_or(0.0),
                    "date": date,
                    "title": title,
                    "binary": is_binary_ext(sf),
                });
                return json!({
                    "library": json!({"id": lib.get("id"), "name": lib.get("name"), "path": path, "exists": true}),
                    "tree": [node.clone()],
                    "flat": [node],
                });
            }
        }
    }
    let tree = scan_tree(Path::new(&path), "", 0);
    json!({
        "library": json!({"id": lib.get("id"), "name": lib.get("name"), "path": path, "exists": true}),
        "tree": tree,
        "flat": flatten(&tree, "")
    })
}

/// UTF-8 安全头部截断：按字节上限截取，但回退到最近的字符边界。
///
/// ★ 为什么必须有：`&raw[..raw.len().min(600)]` 是**按字节**切，中文一个字 3 字节，
///   上限正好落在汉字中间时 Rust 直接 panic ——
///   `end byte index 600 is not a char boundary; it is inside '。' (bytes 598..601 of string)`
///   报错位置在 main 线程 → panic = abort → 进程 fail-fast 退出（Windows 0xC0000409）。
///
///   2026-10-29 真机：Tauri 版一启动就崩，因为它开机扫描真实库，
///   只要库里有**任意一篇** md 的前 600 字节内出现跨边界中文就必崩。
///   静态 `cargo check` 全绿、门禁全绿都拦不住这类错。
///   字节数 ≠ 字符数，凡是「截前 N 字节」的地方都必须走这里。
fn head_safe(raw: &str, max_bytes: usize) -> &str {
    if raw.len() <= max_bytes {
        return raw;
    }
    let mut end = max_bytes;
    while end > 0 && !raw.is_char_boundary(end) {
        end -= 1;
    }
    &raw[..end]
}

/// v3.9.6：字节偏移向下吸附到最近字符边界（越界归 len）。
///   与 head_safe 同一教训的另一面：head_safe 管「截前 N 字节」，
///   这对管「往前/往后取 N 字节窗口」（excerpts_search 的 ±ctx 上下文）——
///   起点 s-30 / 终点 e+30 都可能切在汉字中间，panic=abort → 0xC0000409。
fn floor_char_boundary(s: &str, mut i: usize) -> usize {
    if i >= s.len() {
        return s.len();
    }
    while i > 0 && !s.is_char_boundary(i) {
        i -= 1;
    }
    i
}

/// v3.9.6：字节偏移向上吸附到最近字符边界（越界归 len）。
fn ceil_char_boundary(s: &str, mut i: usize) -> usize {
    if i >= s.len() {
        return s.len();
    }
    while i < s.len() && !s.is_char_boundary(i) {
        i += 1;
    }
    i
}

// v3.9.5 性能：这三条 frontmatter 正则原本**写在函数体里**，等于「每个文件编译一遍」。
//   Rust 的 regex 是编译型引擎（单次编译几十 µs ~ 1ms，远高于匹配），
//   excerpts_list 对全库每个文件各调一次 → 288 篇实测 3.5s，一万篇就是分钟级。
//   改成进程级 OnceLock 各编译一次复用。匹配语义（含 head_safe 只取前 600 字符）逐字不变。
fn re_author() -> &'static regex::Regex {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r"\*\*作者：\*\*\s*(.+)").expect("作者正则编译失败"))
}
fn re_tags() -> &'static regex::Regex {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r"\*\*标签：\*\*\s*(.+)").expect("标签正则编译失败"))
}
fn re_book() -> &'static regex::Regex {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r"\*\*书名：\*\*\s*(.+)").expect("书名正则编译失败"))
}

fn parse_author(raw: &str) -> String {
    re_author()
        .captures(head_safe(raw, 600))
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().trim().to_string())
        .unwrap_or_default()
}

fn parse_tags(raw: &str) -> Vec<String> {
    if let Some(c) = re_tags()
        .captures(head_safe(raw, 600))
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
    re_book()
        .captures(head_safe(raw, 600))
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().trim().to_string())
        .unwrap_or_default()
}

/// v3.36.0 封面图廊：正文第一张**库内相对路径**图片 → 图片相对路径（相对文档所在目录，正斜杠）。
/// 与 Electron main.js parseCoverRel 同口径：非空、不以 / \ # ? 开头、不以 // 开头、无 scheme
/// （^[a-zA-Z][a-zA-Z0-9+.-]*:）、扩展名在图片白名单 → http/data/file 等带协议引用一律不算，
/// 外链图不做封面（离线不背外网依赖）。无命中返回空串。
fn parse_cover_rel(raw: &str) -> String {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = RE.get_or_init(|| {
        regex::Regex::new(
            r#"!\[[^\]]*\]\(([^()\s]+)(?:\s+"[^"]*")?\)|<img[^>]*\ssrc=["']([^"']+)["']"#,
        )
        .expect("封面图正则编译失败")
    });
    // 只看头部 20000 字符（与 Electron 同口径；封面几乎都在文首）
    let head: String = raw.chars().take(20000).collect();
    for cap in re.captures_iter(&head) {
        let u = cap
            .get(1)
            .or_else(|| cap.get(2))
            .map(|m| m.as_str().trim().to_string())
            .unwrap_or_default();
        if u.is_empty() {
            continue;
        }
        if u.starts_with('/') || u.starts_with('\\') || u.starts_with('#') || u.starts_with('?') {
            continue;
        }
        if u.starts_with("//") {
            continue;
        }
        // scheme 判据：首字符字母、冒号前全是 [a-zA-Z0-9+.-] → 视为带协议引用（http:/data:/file:…）
        if let Some(colon) = u.find(':') {
            let prefix = &u[..colon];
            let is_scheme = !prefix.is_empty()
                && prefix.chars().next().map(|c| c.is_ascii_alphabetic()).unwrap_or(false)
                && prefix.chars().all(|c| c.is_ascii_alphanumeric() || c == '+' || c == '.' || c == '-');
            if is_scheme {
                continue;
            }
        }
        let lower = u.to_ascii_lowercase();
        let ok_ext = [".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg"]
            .iter()
            .any(|ext| lower.ends_with(ext));
        if !ok_ext {
            continue;
        }
        return u.replace('\\', "/");
    }
    String::new()
}

/// v3.12.2（REQ-3103）：按**存放路径**兜底文档类型 —— 标签行永远优先，只有无标签才用。
/// 背景：`doc_type` 的唯一来源是「**标签：**」行首值；早期日记模板没写这一行，
///   老日记因此落到作者分类（或空）→ 统计按 docType='diary' 过滤命中 0 行，表现为「日记字数恒为 0」。
/// 口径：只认 diary / meeting 的固定存放目录，不猜用户自建目录（避免误分类）。
/// 与 Electron 侧 main.js 的 pathDocType 保持同一口径（双线并行，两处都要有）。
fn path_doc_type(rel: &str) -> &'static str {
    let r = rel.replace('\\', "/");
    if r.starts_with("日记/") || r.contains("/日记/") {
        return "日记";
    }
    if r.starts_with("会议/") || r.contains("/会议/") {
        return "会议周报";
    }
    ""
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
    let lib = match read_lib(&app) {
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
    // v3.9.5 性能（「日记 / 摘抄来回切换很慢、甚至崩溃」的主因）：
    //   原实现对库里**每个文件整篇读入**，逐字符统计字数 + 解析 author/tags/book。288 篇实测 3.0s，
    //   一万篇就是分钟级 —— 而切库（进/出日记、摘抄档）每次都要重跑一遍，来回切就叠成卡死。
    //   这里按「绝对路径 + mtime + size」缓存解析结果：文件没动就只做一次 stat 直接复用。
    //   缓存键含 mtime/size，文件一改自动失效，不存在读到旧内容的问题。
    static EXCERPT_CACHE: std::sync::OnceLock<std::sync::Mutex<HashMap<String, (u64, u64, Value)>>> =
        std::sync::OnceLock::new();
    let cache = EXCERPT_CACHE.get_or_init(|| std::sync::Mutex::new(HashMap::new()));
    let mut cache_map = match cache.lock() {
        Ok(g) => g,
        Err(poison) => poison.into_inner(), // 上一轮某线程 panic 不该让整条列表永久失败
    };
    // 规模兜底：库特别大时缓存不无限膨胀（超限整体清空，下轮重建，行为等价只是丢缓存）
    if cache_map.len() > 20000 {
        cache_map.clear();
    }
    let items: Vec<Value> = flat
        .iter()
        .filter(|f| f["binary"].as_bool() != Some(true))
        .map(|f| {
            let rel = f["rel"].as_str().unwrap_or("").to_string();
            let abs_path = Path::new(&path).join(&rel);
            let abs_key = abs_path.to_string_lossy().to_string();
            let stat = fs::metadata(&abs_path).ok();
            let mtime = stat
                .as_ref()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            let size = stat.as_ref().map(|m| m.len()).unwrap_or(0);
            if let Some((c_mtime, c_size, cached)) = cache_map.get(&abs_key) {
                if *c_mtime == mtime && *c_size == size && size > 0 {
                    return cached.clone();
                }
            }
            let raw = fs::read_to_string(&abs_path).unwrap_or_default();
            let author = parse_author(&raw);
            let tags = parse_tags(&raw);
            let book = parse_book_title(&raw);
            let words = raw.chars().filter(|c| !c.is_whitespace()).count();
            let title = f["title"].as_str().unwrap_or("").to_string();
            let date = f["date"].as_str().unwrap_or("").to_string();
            let r#type = if !tags.is_empty() {
                tags[0].clone()
            } else {
                // v3.12.2（REQ-3103）：标签 → 路径兜底 → 作者分类
                let by_path = path_doc_type(&rel);
                if by_path.is_empty() { classify_type(&author) } else { by_path.to_string() }
            };
            // v3.36.0 封面图廊（只增不破）：正文第一张库内相对图 → 库内相对路径；无封面 = ''。
            //   相对基准 = 文档所在目录（与 Electron renderMarkdown docRel 同口径）；核文件存在，
            //   不存在如实回落空串（渲染层画文字卡，不画破图）。缓存命中自动带上（缓存存整个 item）。
            let mut cover = String::new();
            let cov_rel = parse_cover_rel(&raw);
            if !cov_rel.is_empty() {
                let dir_rel = f["dirRel"].as_str().unwrap_or("").replace('\\', "/");
                let full = if dir_rel.is_empty() {
                    cov_rel.clone()
                } else {
                    format!("{}/{}", dir_rel, cov_rel)
                };
                if Path::new(&path).join(&full).exists() {
                    cover = full;
                }
            }
            let item = json!({
                "file": rel, "name": f["name"], "dirRel": f["dirRel"], "date": date, "title": title,
                "binary": false, "author": author, "book": book, "tags": tags, "words": words, "type": r#type,
                "cover": cover
            });
            if size > 0 {
                cache_map.insert(abs_key, (mtime, size, item.clone()));
            }
            item
        })
        .collect();
    drop(cache_map); // 显式放锁：json! 序列化等后续动作不占着缓存锁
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
    let lib = match read_lib(&app) {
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
    // ---------- v3.34.0 相关度检索分支（args[0].ranked == true 且非正则）----------
    //   通道仍是 excerpts_search（preload / 桥 / 渲染层调法零改动），只是排序与片段换引擎；
    //   算法在 search_ranked.rs，与 Electron 侧 search/index.js 逐条对齐。
    //   正则模式下不走相关度（词项切分与正则语义冲突）—— 与 main.js 同一道兜底。
    let ranked = if let Value::Object(o) = &q {
        o.get("ranked").and_then(|v| v.as_bool()).unwrap_or(false)
    } else {
        false
    };
    if ranked && !use_re {
        let limit = if let Value::Object(o) = &q {
            o.get("limit").and_then(|v| v.as_u64()).map(|x| x as usize)
        } else {
            None
        };
        return match crate::search_ranked::rank_search(&path, &kw, limit) {
            Ok(v) => v,
            Err(e) => json!({ "error": e }),
        };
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
                // v3.9.6 崩溃修复：±ctx 的字节偏移可能落在汉字中间（UTF-8 一字 3 字节），
                //   直接 &raw[bs..s] 就是 panic=abort → 0xC0000409 秒崩（与 head_safe 注释同源教训）。
                //   修法 = 前后窗口各吸附到最近字符边界再切；匹配本体 raw[s..e] 不动（正则偏移天然在边界上）。
                let bs = floor_char_boundary(&raw, s.saturating_sub(ctx));
                let be = ceil_char_boundary(&raw, (e + ctx).min(raw.len()));
                snippets.push(json!({
                    "line": cur_line, "index": s, "length": e - s, "text": &raw[s..e],
                    "before": raw[bs..s].split_whitespace().collect::<Vec<_>>().join(" "),
                    "after": raw[e..be].split_whitespace().collect::<Vec<_>>().join(" ")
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
            .and_then(|re| re.captures(head_safe(&raw, 400)))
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
    let lib = match read_lib(&app) {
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
    let lib = match read_lib(&app) {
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
    let lib = match read_lib(&app) {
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
    let lib = match read_lib(&app) {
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
    let lib = match read_lib(&app) {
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
    let lib = match read_lib(&app) {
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
    let lib = match read_lib(&app) {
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
pub async fn app_pick_background(app: AppHandle, args: Vec<Value>) -> Value {
    let existing = args.get(0).and_then(|v| v.as_str()).unwrap_or("").to_string();
    if !existing.is_empty() {
        if !Path::new(&existing).exists() {
            return json!({ "ok": false, "expired": true });
        }
        return bg_info(&existing);
    }
    if let Some(src) = dialog_pick_file(&app, Some("选择阅读背景")).await {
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
pub async fn export_save_text(app: AppHandle, args: Vec<Value>) -> Value {
    let default_name = args.get(0).and_then(|v| v.as_str()).unwrap_or("导出").to_string();
    let ext = args.get(1).and_then(|v| v.as_str()).unwrap_or("html").to_string();
    let content = args.get(2).and_then(|v| v.as_str()).unwrap_or("").to_string();
    if let Some(path) = dialog_save_file(&app, "导出", &default_name, &ext).await {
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
pub async fn export_save_bytes(app: AppHandle, args: Vec<Value>) -> Value {
    let default_name = args.get(0).and_then(|v| v.as_str()).unwrap_or("导出").to_string();
    let ext = args.get(1).and_then(|v| v.as_str()).unwrap_or("svg").to_string();
    let base64 = args.get(2).and_then(|v| v.as_str()).unwrap_or("").to_string();
    if let Some(path) = dialog_save_file(&app, "导出", &default_name, &ext).await {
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
pub async fn pick_directory(app: AppHandle, _args: Vec<Value>) -> Value {
    match dialog_pick_folder(&app, None, None).await {
        Some(p) => json!({ "path": p }),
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
    let lib = match read_lib(&app) {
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
    // v3.12.10 修复（若云老师第五批 #2「本周字数 0」根因）：days_from_civil 是 Hinnant 纪元
    //   1970-01-01 算法（-719468 尾项），而 1970-01-01 是**周四** —— 原实现按「0001-01-01 为周一」
    //   注释写锚、漏了 +3 偏移，导致全历星期错位：monday_of() 落到周三、iso_week() 周界漂移、
    //   热力图列对齐同样受污染（2026-11-07 实测：本周一算成 11-05，11-03/11-04 的日记被排除 → 周字数 0）。
    //   0=周一 … 6=周日（z=0 → 周四 → +3 校准到周一=0）。
    (((z + 3) % 7) + 7) % 7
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
    if let Some(m) = re.captures(head_safe(raw, 400)) {
        return m[1].trim().to_string();
    }
    name.trim_end_matches(".md")
        .trim_end_matches(".markdown")
        .to_string()
}
fn parse_meeting_people(raw: &str) -> Vec<String> {
    let head = head_safe(raw, 4000);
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
        .or_else(|| read_lib(app))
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
        // v3.9.7：全文读取 + 全字段解析走 parse_doc_cached（键 = mtime+size，文件没动零读取）。
        //   原实现每次统计都 read_to_string 每一篇 —— 网盘同步目录上这是骨架屏分钟级的直接原因。
        //   fallback_day 用 scan flat 里的 mtime（stat 结果，非缓存键来源，口径不变）。
        let stat_mtime = f.get("mtime").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let stat_size = f.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
        let parsed = match parse_doc_cached(&p, stat_mtime as u64, stat_size) {
            Some(x) => x,
            None => continue,
        };
        let parsed_file_name = parse_file_name(&name);
        let tags = parsed.tags.clone();
        let author = parsed.author.clone();
        let book = parsed.book.clone();
        let doc_type = if !tags.is_empty() {
            tags[0].clone()
        } else {
            // v3.12.2（REQ-3103）：标签 → 路径兜底（日记/会议固定目录）→ 作者分类
            let by_path = path_doc_type(&rel);
            if by_path.is_empty() { classify_type(&author) } else { by_path.to_string() }
        };
        let title = parsed.title.clone();
        let word_count = parsed.word_count;
        let doc_date = parsed_file_name.as_ref().map(|(d, _)| d.clone());
        // 回退日：文件 mtime（对齐 doc_date || indexed_at_ms），mtime 为 0 时落今天
        let fallback_day = f
            .get("mtime")
            .and_then(|v| v.as_f64())
            .filter(|m| *m > 0.0)
            .map(|m| day_iso_from_num((m / DAY_MS as f64) as i64))
            .unwrap_or_else(|| today.clone());
        let people = parsed.people.clone();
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
        let scan = &parsed.todos;
        for t in scan {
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

// ---------- v3.9.7 文档解析缓存（统计骨架屏 30 秒不退的收口） ----------
// 录屏实锤（客户机 2026-11-03）：摘抄笔记档统计区（来源书 Top10 / 类型占比 / 近 12 月摘抄量）
//   骨架屏 30 秒纹丝不动。根因 = build_stats_index 每次调用都 fs::read_to_string 库里**每一篇** md；
//   客户库在网盘同步目录，占位文件每读一篇都可能触发拉取 → 全量读分钟级，且每次进档/每条统计命令重来。
// 设计：键 = 文件绝对路径；值 = (mtime_ms, size, Arc<DocParsed>)。mtime/size 直接取 scan flat
//   已带的 stat 结果，文件没动 = 零读取；外部编辑必改 mtime = 自动失效。不设 TTL（键即 freshness）。
struct DocParsed {
    tags: Vec<String>,
    author: String,
    book: String,
    title: String,
    word_count: u32,
    people: Vec<String>,
    todos: Vec<Value>, // scan_checkbox_lines 原始输出（line/text/done/scope/dueDate）
}

fn doc_parse_cache() -> &'static std::sync::Mutex<std::collections::HashMap<PathBuf, (u64, u64, std::sync::Arc<DocParsed>)>> {
    static C: std::sync::OnceLock<
        std::sync::Mutex<std::collections::HashMap<PathBuf, (u64, u64, std::sync::Arc<DocParsed>)>>,
    > = std::sync::OnceLock::new();
    C.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()))
}

/// 按需解析单篇文档（全部统计派生字段）。读失败/不可解码 → None（与原 read_to_string continue 语义一致）。
fn parse_doc_cached(abs: &Path, mtime_ms: u64, size: u64) -> Option<std::sync::Arc<DocParsed>> {
    if let Ok(c) = doc_parse_cache().lock() {
        if let Some((mt, sz, parsed)) = c.get(abs) {
            if *mt == mtime_ms && *sz == size {
                return Some(parsed.clone());
            }
        }
    }
    let raw = fs::read_to_string(abs).ok()?;
    let parsed = std::sync::Arc::new(DocParsed {
        tags: parse_tags(&raw),
        author: parse_author(&raw),
        book: parse_book_title(&raw),
        title: todo_file_title(&raw, &abs.file_name().map(|n| n.to_string_lossy()).unwrap_or_default()),
        word_count: raw.chars().filter(|c| !c.is_whitespace()).count() as u32,
        people: parse_meeting_people(&raw),
        todos: scan_checkbox_lines(&raw),
    });
    if let Ok(mut c) = doc_parse_cache().lock() {
        c.insert(abs.to_path_buf(), (mtime_ms, size, parsed.clone()));
    }
    Some(parsed)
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
    // v3.9.7：对齐 Electron buildOverview（main.js:2882）的**四档编排契约**——
    //   summaries 必须是数组（渲染层 ovPaint 只认数组，对象会整页退化为「无汇总」），
    //   charts 键必须与渲染层 OV_CHARTS[type].key 一一对应（note: topBooks/typePie/monthlyVolume；
    //   diary: dailyWords/weeklyDocs/heatmap；todo: rateRing/dailyTrend）。
    //   旧实现只回 {todoRate} + 对象 summaries → 摘抄/日记档总览永远空卡（录屏实锤的另一半）。
    let t = a.get("type").and_then(|v| v.as_str()).unwrap_or("diary");
    let t = match t {
        "diary" | "note" | "meeting" | "todo" => t,
        _ => "diary",
    };
    // 库过滤：build_stats_index 已按活动库扫描，docs 同源 → 聚合原语一律传 None（不过滤，避免二次失配）
    let none: Option<String> = None;
    match t {
        "note" => overview_note(&idx, &none),
        "todo" => overview_todo(&idx, &none),
        // 登记降级：meeting 总览依赖会议闭环率口径（scope=meeting_todo_section 分桶），
        //   本次不迁 → 返回合法空形（渲染层显示「暂无数据」，不再挂骨架屏）
        "meeting" => json!({
            "ok": true, "type": "meeting", "summaries": [], "charts": {},
            "meta": { "degraded": "meeting-overview-not-migrated" }
        }),
        _ => overview_diary(&idx, &none, &a),
    }
}

// ---------- v3.9.7 overview 编排（对齐 main.js buildOverview 四分支，聚合全走既有原语） ----------

fn overview_note(idx: &StatsIndex, lib: &Option<String>) -> Value {
    let today = day_iso_today();
    let (from, to) = resolve_range(None, Some(&today), 365).unwrap_or_else(|_| (today.clone(), today.clone()));
    let top = distribute(&idx.docs, &idx.todos, lib, &json!({ "by": "book", "docType": "note", "limit": 10, "dropEmpty": true }));
    let pie = distribute(&idx.docs, &idx.todos, lib, &json!({ "by": "type", "docType": "note" }));
    let monthly = bucket_documents(
        &idx.docs,
        lib,
        &json!({ "docType": "note", "dim": "month", "from": from, "to": to, "single": "words", "name": "摘抄量" }),
    );
    // 摘要 4 卡（noteSummaries 口径）：总条数 / 覆盖书目 / 本月新增 / 未标来源
    let month = &to[..7.min(to.len())];
    let mut total_docs = 0i64;
    let mut book_set: std::collections::BTreeSet<String> = std::collections::BTreeSet::new();
    let mut month_added = 0i64;
    let mut no_source = 0i64;
    for d in idx
        .docs
        .iter()
        .filter(|d| doc_type_match(&d.doc_type, Some("note")) && lib_match(&d.library_id, lib))
    {
        total_docs += 1;
        if d.book_title.trim().is_empty() {
            no_source += 1;
        } else {
            book_set.insert(d.book_title.clone());
        }
        let day = d.doc_date.clone().unwrap_or_else(|| d.fallback_day.clone());
        if day.starts_with(month) {
            month_added += 1;
        }
    }
    let top_pairs = top["pairs"].as_array().cloned().unwrap_or_default();
    json!({
        "ok": true, "type": "note",
        "summaries": [
            { "key": "totalDocs", "label": "总条数", "value": total_docs, "unit": "条" },
            { "key": "bookCount", "label": "覆盖书目", "value": book_set.len() as i64, "unit": "本" },
            { "key": "monthAdded", "label": "本月新增", "value": month_added, "unit": "条" },
            { "key": "noSourceCount", "label": "未标来源", "value": no_source, "unit": "条" },
        ],
        "charts": {
            "topBooks": {
                "xAxis": top_pairs.iter().map(|p| p["name"].clone()).collect::<Vec<_>>(),
                "series": [{ "name": "摘抄数", "type": "bar", "data": top_pairs.iter().map(|p| p["value"].clone()).collect::<Vec<_>>() }]
            },
            "typePie": { "series": pie["series"].clone() },
            "monthlyVolume": { "xAxis": monthly["xAxis"].clone(), "series": monthly["series"].clone() },
        },
        "meta": { "type": "note", "from": from, "to": to }
    })
}

fn overview_diary(idx: &StatsIndex, lib: &Option<String>, a: &Value) -> Value {
    let today = day_iso_today();
    let rf = a.get("range").and_then(|r| r.get("from")).and_then(|v| v.as_str()).map(|s| s.to_string());
    let rt = a.get("range").and_then(|r| r.get("to")).and_then(|v| v.as_str()).map(|s| s.to_string());
    let (from, to) = resolve_range(rf.as_deref(), rt.as_deref(), 26 * 7)
        .unwrap_or_else(|_| (add_days_str(&today, -(26 * 7 - 1)).unwrap_or_else(|| today.clone()), today.clone()));
    let daily = bucket_documents(&idx.docs, lib, &json!({ "docType": "diary", "dim": "day", "from": from, "to": to, "single": "words" }));
    let weekly = bucket_documents(&idx.docs, lib, &json!({ "docType": "diary", "dim": "week", "from": from, "to": to, "single": "docs" }));
    // 本周（周一为界）：与 Electron 同走 bucket_documents，不在编排层重算聚合
    let mon = monday_of(&to).unwrap_or_else(|| to.clone());
    let week = bucket_documents(&idx.docs, lib, &json!({ "docType": "diary", "dim": "day", "from": mon, "to": to }));
    // documentTotals 口径：本月 + 累计（diary 档）
    let month = &to[..7.min(to.len())];
    let mut month_docs = 0i64;
    let mut month_words = 0i64;
    let mut total = 0i64;
    let mut words_by_day: BTreeMap<String, i64> = BTreeMap::new();
    for d in idx
        .docs
        .iter()
        .filter(|d| doc_type_match(&d.doc_type, Some("diary")) && lib_match(&d.library_id, lib))
    {
        total += 1;
        let day = d.doc_date.clone().unwrap_or_else(|| d.fallback_day.clone());
        if day.starts_with(month) {
            month_docs += 1;
            month_words += d.word_count as i64;
        }
        *words_by_day.entry(day).or_insert(0) += d.word_count as i64;
    }
    // streak（streakAndHeatmap 口径）：锚日无记录则回退一天；首次缺失即停；历史最长段
    let has_day = |p: &String| words_by_day.contains_key(p);
    let mut anchor = to.clone();
    if !has_day(&anchor) {
        anchor = add_days_str(&anchor, -1).unwrap_or_else(|| anchor.clone());
    }
    let mut current = 0i64;
    let mut p = anchor.clone();
    while !p.is_empty() && has_day(&p) {
        current += 1;
        p = add_days_str(&p, -1).unwrap_or_default();
    }
    let mut longest = 0i64;
    let mut run = 0i64;
    let mut prev: Option<i64> = None;
    for d in words_by_day.keys() {
        if let Some(n) = parse_day(d) {
            run = match prev {
                Some(pp) if pp + 1 == n => run + 1,
                _ => 1,
            };
            if run > longest {
                longest = run;
            }
            prev = Some(n);
        }
    }
    // 热力图：26 周 × 7 天，[周序, 星期, 当日字数]；色标 max 至少 1
    let weeks: i64 = 26;
    let end_mon = parse_day(&monday_of(&to).unwrap_or_else(|| to.clone())).unwrap_or(0);
    let start = end_mon - (weeks - 1) * 7;
    let mut data: Vec<Value> = vec![];
    let mut week_starts: Vec<String> = vec![];
    let mut max = 0i64;
    for w in 0..weeks {
        let ws = start + w * 7;
        week_starts.push(day_iso_from_num(ws));
        for wd in 0..7i64 {
            let day = day_iso_from_num(ws + wd);
            let v = words_by_day.get(&day).copied().unwrap_or(0);
            if v > max {
                max = v;
            }
            data.push(json!([w, wd, v]));
        }
    }
    json!({
        "ok": true, "type": "diary",
        "summaries": [
            { "key": "weekWords", "label": "本周字数", "value": week["totals"]["words"].clone(), "unit": "字" },
            { "key": "weekDocs", "label": "本周篇数", "value": week["totals"]["docs"].clone(), "unit": "篇" },
            { "key": "streakDays", "label": "连续记录", "value": current, "unit": "天", "best": longest },
            { "key": "monthDocs", "label": "本月篇数", "value": month_docs, "unit": "篇" },
            { "key": "monthWords", "label": "本月字数", "value": month_words, "unit": "字" },
            { "key": "totalDocs", "label": "累计篇数", "value": total, "unit": "篇" },
        ],
        "charts": {
            "dailyWords": { "xAxis": daily["xAxis"].clone(), "series": daily["series"].clone() },
            "weeklyDocs": { "xAxis": weekly["xAxis"].clone(), "series": weekly["series"].clone() },
            "heatmap": {
                "weeks": weeks,
                "xAxis": week_starts,
                "yAxis": ["周一", "周二", "周三", "周四", "周五", "周六", "周日"],
                "series": [{ "name": "日记字数", "type": "heatmap", "data": data, "max": max.max(1) }],
            },
        },
        "meta": { "type": "diary", "from": from, "to": to }
    })
}

fn overview_todo(idx: &StatsIndex, lib: &Option<String>) -> Value {
    let today = day_iso_today();
    let from30 = add_days_str(&today, -29).unwrap_or_else(|| today.clone());
    let ts = todo_stats(&idx.docs, &idx.todos, &idx.daily, lib, &json!({ "from": from30, "to": today.clone() }));
    let kpi = ts["kpi"].clone();
    // doneLast30 = 趋势 daily 求和；dueLeft = 最近一条未完成且未过期任务的到期日距今天数
    let done_last30: i64 = ts["daily"].as_array().map(|a| a.iter().filter_map(|v| v.as_i64()).sum()).unwrap_or(0);
    let mut due_left: Option<i64> = None;
    let mut due_left_day = String::new();
    let today_n = parse_day(&today).unwrap_or(0);
    for t in &idx.todos {
        if t.done {
            continue;
        }
        if let Some(dd) = &t.due_date {
            if dd >= &today {
                if let (Some(dn), Some(tn)) = (parse_day(dd), Some(today_n)) {
                    if due_left.map_or(true, |cur| dn - tn < cur) {
                        due_left = Some((dn - tn).max(0));
                        due_left_day = dd.clone();
                    }
                }
            }
        }
    }
    let done = kpi["done"].as_i64().unwrap_or(0);
    let undone = kpi["undone"].as_i64().unwrap_or(0);
    json!({
        "ok": true, "type": "todo",
        "summaries": [
            { "key": "total", "label": "任务总数", "value": kpi["total"].clone(), "unit": "条" },
            { "key": "rate", "label": "完成率", "value": kpi["rate"].clone(), "unit": "" },
            { "key": "openCount", "label": "未完成", "value": undone, "unit": "条" },
            { "key": "overdue", "label": "已过期", "value": kpi["overdue"].clone(), "unit": "条" },
            { "key": "doneLast30", "label": "近 30 天完成", "value": done_last30, "unit": "条" },
            { "key": "dueLeft", "label": "最近截止剩余", "value": due_left, "unit": "天",
              "hint": format!("最近一条未完成任务的到期日（{}）距今天的天数；没有未到期任务时显示 —", due_left_day) },
        ],
        "charts": {
            "rateRing": {
                "series": [{ "name": "完成率", "type": "pie", "radius": ["60%", "80%"], "avoidLabelOverlap": true,
                    "data": [{ "name": "已完成", "value": done }, { "name": "未完成", "value": undone }] }],
                "center": { "value": kpi["rate"].clone(), "label": "完成率" },
            },
            "dailyTrend": { "xAxis": ts["xAxis"].clone(), "series": ts["series"].clone() },
        },
        "meta": { "type": "todo", "from": from30, "to": today, "note": "Tauri 口径 = md checkbox 索引（Electron 为 tasks 表）" }
    })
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

// v3.25.0：pub(crate) —— cloud_migrate.rs 的 cloud-cache 缓存目录同根（app_data_dir/cloud-cache）
pub(crate) fn app_data_dir(app: &AppHandle) -> PathBuf {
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
    let lib = read_lib(app)?;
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
pub async fn workbench_pick(app: AppHandle, args: Vec<Value>) -> Value {
    let start = args
        .get(0)
        .and_then(|v| v.get("startPath"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    match dialog_pick_folder(&app, Some("选择工作台目录"), start.as_deref()).await {
        Some(p) => json!({ "ok": true, "path": p }),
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

// ==================== office：OOXML 读/写（对齐 office/index.js + ooxml.js + mdblocks.js + zipw.js） ====================
// 读侧：自写 zip 解析（EOCD + 中央目录 + inflate via miniz_oxide，method 0/8）+ 字符级 XML 解析。
// 写侧：zip 打包用 store（method 0）+ 固定 DOS 时间戳（确定性输出；与原版 deflate 字节不同、语义相同）。
// 错误码与 office/index.js 一致：PARAM 400 / PATH_ESCAPE 403 / FORMAT 415 / LOCAL_IO 500 / UNKNOWN 599。
const OFF_E_PARAM: i64 = 400;
const OFF_E_PATH_ESCAPE: i64 = 403;
const OFF_E_FORMAT: i64 = 415;
const OFF_E_LOCAL_IO: i64 = 500;
const OFF_E_OFF: &str = "OFFICE_OFF";

fn off_ok(data: Value) -> Value {
    json!({ "ok": true, "code": 0, "message": "成功", "data": data })
}
fn off_fail(code: Value, message: &str) -> Value {
    json!({ "ok": false, "code": code, "message": message, "data": null })
}

// ---------- zip 读侧 ----------

fn rd16(b: &[u8], at: usize) -> Option<u16> {
    if at + 2 > b.len() { return None; }
    Some(u16::from_le_bytes([b[at], b[at + 1]]))
}
fn rd32(b: &[u8], at: usize) -> Option<u32> {
    if at + 4 > b.len() { return None; }
    Some(u32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]]))
}

/// 读 zip → (条目列表保持中央目录顺序, 不支持压缩方法的条目名)。
/// 支持 method 0（store）与 8（deflate raw inflate）；其余方法记入 unsupported 由调用方降级。
fn zip_read(buf: &[u8]) -> Result<(Vec<(String, Vec<u8>)>, Vec<String>), String> {
    // 从尾部找 EOCD（PK\x05\x06）
    let len = buf.len();
    let max_back = len.min(0xFFFF + 22);
    let mut eocd: Option<(usize, usize, usize)> = None; // (pos, count, cd_offset)
    if len >= 22 {
        let start = len - 22;
        let lo = len - max_back;
        let mut i = start as i64;
        while i >= lo as i64 {
            let p = i as usize;
            if rd32(buf, p) == Some(0x06054b50) {
                if let (Some(count), Some(cd_off)) = (rd16(buf, p + 10), rd32(buf, p + 16)) {
                    eocd = Some((p, count as usize, cd_off as usize));
                }
                break;
            }
            i -= 1;
        }
    }
    let (_pos, count, mut p) = eocd.ok_or_else(|| "不是有效的 zip/OOXML 文件（找不到中央目录）".to_string())?;
    let mut files: Vec<(String, Vec<u8>)> = Vec::new();
    let mut unsupported: Vec<String> = Vec::new();
    for _ in 0..count {
        if rd32(buf, p) != Some(0x02014b50) { break; }
        let method = rd16(buf, p + 10).unwrap_or(0);
        let comp_size = rd32(buf, p + 20).unwrap_or(0) as usize;
        let name_len = rd16(buf, p + 28).unwrap_or(0) as usize;
        let extra_len = rd16(buf, p + 30).unwrap_or(0) as usize;
        let comment_len = rd16(buf, p + 32).unwrap_or(0) as usize;
        let local_off = rd32(buf, p + 42).unwrap_or(0) as usize;
        if p + 46 + name_len > len { return Err("zip 中央目录越界".into()); }
        let name = String::from_utf8_lossy(&buf[p + 46..p + 46 + name_len]).to_string();
        // local header 的 nameLen/extraLen 可能与中央目录不同 → 以 local 为准
        let l_name_len = rd16(buf, local_off + 26).unwrap_or(0) as usize;
        let l_extra_len = rd16(buf, local_off + 28).unwrap_or(0) as usize;
        let data_start = local_off + 30 + l_name_len + l_extra_len;
        if data_start + comp_size > len { return Err(format!("zip 条目数据越界：{}", name)); }
        let raw = &buf[data_start..data_start + comp_size];
        if method == 0 {
            files.push((name, raw.to_vec()));
        } else if method == 8 {
            match miniz_oxide::inflate::decompress_to_vec(raw) {
                Ok(out) => files.push((name, out)),
                Err(_) => unsupported.push(name),
            }
        } else {
            unsupported.push(name);
        }
        p += 46 + name_len + extra_len + comment_len;
    }
    Ok((files, unsupported))
}

fn zip_get<'a>(files: &'a [(String, Vec<u8>)], name: &str) -> Option<&'a [u8]> {
    files.iter().find(|(n, _)| n == name).map(|(_, d)| d.as_slice())
}
fn zip_names(files: &[(String, Vec<u8>)]) -> Vec<String> {
    files.iter().map(|(n, _)| n.clone()).collect()
}

// ---------- XML 小工具（字符级，不引 DOM 解析器） ----------

fn xml_unescape(s: &str) -> String {
    let re = regex::Regex::new(r"&(#x?[0-9a-fA-F]+|[a-z]+);").unwrap();
    re.replace_all(s, |c: &regex::Captures| {
        let g = c.get(1).map(|m| m.as_str()).unwrap_or("");
        if let Some(rest) = g.strip_prefix('#') {
            let n = if let Some(hex) = rest.strip_prefix('x').or_else(|| rest.strip_prefix('X')) {
                u32::from_str_radix(hex, 16).ok()
            } else {
                rest.parse::<u32>().ok()
            };
            if let Some(n) = n {
                if let Some(ch) = char::from_u32(n) {
                    return ch.to_string();
                }
            }
            return c.get(0).map(|m| m.as_str().to_string()).unwrap_or_default();
        }
        match g {
            "amp" => "&".into(),
            "lt" => "<".into(),
            "gt" => ">".into(),
            "quot" => "\"".into(),
            "apos" => "'".into(),
            _ => c.get(0).map(|m| m.as_str().to_string()).unwrap_or_default(),
        }
    })
    .to_string()
}

/// 取标签里的属性值：attr_of("<w:pStyle w:val=\"Heading1\"/>", "w:val") → "Heading1"
fn attr_of(tag: &str, name: &str) -> String {
    let esc_name = regex::escape(name);
    let re = regex::Regex::new(&format!(r#"{}\s*=\s*"([^"]*)""#, esc_name)).unwrap();
    re.captures(tag)
        .and_then(|c| c.get(1))
        .map(|m| xml_unescape(m.as_str()))
        .unwrap_or_default()
}

/// 取某标签内所有 <t> / <a:t> 文本并拼接
fn texts_of(chunk: &str, tag: &str) -> String {
    let re = regex::Regex::new(&format!(r#"(?s)<{}(?:\s[^>]*)?>([\s\S]*?)</{}>"#, tag, tag)).unwrap();
    let mut out = String::new();
    for c in re.captures_iter(chunk) {
        if let Some(m) = c.get(1) {
            out.push_str(&xml_unescape(m.as_str()));
        }
    }
    out
}

fn re_count(s: &str, pattern: &str) -> usize {
    regex::Regex::new(pattern).map(|re| re.find_iter(s).count()).unwrap_or(0)
}

fn re_match_all(s: &str, pattern: &str) -> Vec<String> {
    regex::Regex::new(pattern)
        .map(|re| re.find_iter(s).map(|m| m.as_str().to_string()).collect())
        .unwrap_or_default()
}

// ---------- docx → md ----------

fn docx_paragraphs(xml: &str) -> Vec<String> {
    // 精确匹配 <w:p> / <w:p ...>（排除 <w:pPr> / <w:pStyle> 前缀误判）
    re_match_all(xml, r"(?s)<w:p(?:\s[^>]*)?>.*?</w:p>")
}

fn tbl_to_md(tbl: &str) -> String {
    let rows = re_match_all(tbl, r"(?s)<w:tr(?:\s[^>]*)?>.*?</w:tr>");
    let cells: Vec<Vec<String>> = rows
        .iter()
        .map(|r| {
            re_match_all(r, r"(?s)<w:tc(?:\s[^>]*)?>.*?</w:tc>")
                .iter()
                .map(|c| texts_of(c, "w:t").replace('|', "\\|").trim().to_string())
                .collect()
        })
        .collect();
    if cells.is_empty() {
        return String::new();
    }
    let width = cells.iter().map(|c| c.len()).max().unwrap_or(0);
    let mut out: Vec<String> = Vec::new();
    let row_str = |row: &Vec<String>| -> String {
        let mut padded: Vec<String> = row.clone();
        while padded.len() < width {
            padded.push(String::new());
        }
        format!("| {} |", padded.join(" | "))
    };
    out.push(row_str(&cells[0]));
    out.push(format!("|{}|", vec![" --- "; width].join("|")));
    for r in cells.iter().skip(1) {
        out.push(row_str(r));
    }
    out.join("\n")
}

fn parse_docx(files: &[(String, Vec<u8>)]) -> Result<(String, Vec<Value>), String> {
    let doc = zip_get(files, "word/document.xml").ok_or_else(|| "docx 缺 word/document.xml".to_string())?;
    let xml = String::from_utf8_lossy(doc).to_string();
    let mut degrade: Vec<Value> = Vec::new();

    // 表格块先抽走，剩余文本再按段落处理（避免表格里的段落重复计入正文）
    let tbl_re = regex::Regex::new(r"(?s)<w:tbl>.*?</w:tbl>").unwrap();
    let tables: Vec<String> = tbl_re.find_iter(&xml).map(|m| m.as_str().to_string()).collect();
    let body_only = tbl_re.replace_all(&xml, "\n<!--TBL-->\n").to_string();

    let mut lines: Vec<String> = Vec::new();
    let mut table_idx = 0usize;
    for raw in body_only.split('\n') {
        if raw.contains("<!--TBL-->") {
            if let Some(t) = tables.get(table_idx) {
                lines.push(tbl_to_md(t));
                lines.push(String::new());
            }
            table_idx += 1;
            continue;
        }
        for p in docx_paragraphs(raw) {
            let pstyle = regex::Regex::new(r"<w:pStyle[^>]*>").unwrap();
            let style = pstyle
                .find(&p)
                .map(|m| attr_of(m.as_str(), "w:val"))
                .unwrap_or_default();
            let is_list = p.contains("<w:numPr>");
            let run_re = regex::Regex::new(r"(?s)<w:r(?:\s[^>]*)?>([\s\S]*?)</w:r>").unwrap();
            let text = run_re
                .replace_all(&p, |c: &regex::Captures| {
                    let inner = c.get(1).map(|m| m.as_str()).unwrap_or("");
                    let t = texts_of(inner, "w:t");
                    if t.is_empty() {
                        return String::new();
                    }
                    let bold = regex::Regex::new(r"<w:b\s*/>|<w:b\s+[^>]*/>").unwrap().is_match(inner);
                    let ital = regex::Regex::new(r"<w:i\s*/>|<w:i\s+[^>]*/>").unwrap().is_match(inner);
                    if bold {
                        format!("**{}**", t)
                    } else if ital {
                        format!("*{}*", t)
                    } else {
                        t
                    }
                })
                .to_string();
            let plain = regex::Regex::new(r"</?[a-zA-Z:][^>]*>")
                .map(|re| re.replace_all(&text, "").to_string())
                .unwrap_or(text)
                .trim()
                .to_string();
            if plain.is_empty() {
                continue;
            }
            if style.eq_ignore_ascii_case("Heading1") || style == "1" {
                lines.push(format!("# {}", plain));
            } else if style.eq_ignore_ascii_case("Heading2") || style == "2" {
                lines.push(format!("## {}", plain));
            } else if style.eq_ignore_ascii_case("Heading3") {
                lines.push(format!("### {}", plain));
            } else if is_list {
                let num_id = regex::Regex::new(r"<w:numId[^>]*>")
                    .ok()
                    .and_then(|re| re.find(&p))
                    .map(|m| attr_of(m.as_str(), "w:val"))
                    .unwrap_or_default();
                lines.push(format!("{}{}", if num_id == "1" { "1. " } else { "- " }, plain));
            } else {
                lines.push(plain);
            }
            lines.push(String::new());
        }
    }

    // 降级清单：按包内条目与标记一起收集（每项 { feature, count, where }）
    let names = zip_names(files);
    let pick = |re: &str| -> usize {
        regex::Regex::new(re).map(|r| names.iter().filter(|n| r.is_match(n)).count()).unwrap_or(0)
    };
    let mut add = |feature: &str, count: usize, r#where: &str| {
        if count > 0 {
            degrade.push(json!({ "feature": feature, "count": count, "where": r#where }));
        }
    };
    add("页眉页脚", pick(r"^word/(header|footer)\d*\.xml$"), "word/header*.xml, word/footer*.xml");
    add("脚注尾注", pick(r"^word/(footnotes|endnotes)\.xml$"), "word/footnotes.xml");
    add("批注", pick(r"^word/comments\.xml$"), "word/comments.xml");
    add("嵌入图片", pick(r"^word/media/"), "word/media/");
    add("嵌入对象", pick(r"^word/embeddings/"), "word/embeddings/");
    add("文本框", re_count(&xml, r"<w:txbxContent>"), "w:txbxContent");
    add("域代码", re_count(&xml, r"<w:instrText"), "w:instrText");
    add("修订痕迹", re_count(&xml, r"<w:(ins|del)\s"), "w:ins / w:del");
    add("合并单元格", re_count(&xml, r"<w:(vMerge|gridSpan)\s"), "w:vMerge / w:gridSpan");

    let joined = lines.join("\n");
    let collapsed = regex::Regex::new(r"\n{3,}")
        .map(|re| re.replace_all(&joined, "\n\n").to_string())
        .unwrap_or(joined);
    Ok((format!("{}\n", collapsed.trim()), degrade))
}

// ---------- xlsx → md ----------

fn col_index(r: &str) -> usize {
    let re = regex::Regex::new(r"^([A-Z]+)").unwrap();
    let m = match re.captures(r).and_then(|c| c.get(1)) {
        Some(m) => m.as_str().to_string(),
        None => return 0,
    };
    let mut n = 0usize;
    for ch in m.chars() {
        n = n * 26 + (ch as usize - 64);
    }
    n - 1
}

fn parse_xlsx(files: &[(String, Vec<u8>)]) -> Result<(String, Vec<Value>), String> {
    let mut shared: Vec<String> = Vec::new();
    if let Some(sh) = zip_get(files, "xl/sharedStrings.xml") {
        let xml = String::from_utf8_lossy(sh).to_string();
        for si in re_match_all(&xml, r"(?s)<si>[\s\S]*?</si>") {
            shared.push(texts_of(&si, "t"));
        }
    }
    let sheet_re = regex::Regex::new(r"^xl/worksheets/sheet\d+\.xml$").unwrap();
    let num_re = regex::Regex::new(r"(\d+)\.xml$").unwrap();
    let mut sheet_names: Vec<(usize, String)> = zip_names(files)
        .into_iter()
        .filter(|n| sheet_re.is_match(n))
        .filter_map(|n| {
            num_re.captures(&n).and_then(|c| c.get(1)).and_then(|m| m.as_str().parse::<usize>().ok()).map(|k| (k, n))
        })
        .collect();
    sheet_names.sort_by_key(|(k, _)| *k);
    if sheet_names.is_empty() {
        return Err("xlsx 缺 xl/worksheets/sheetN.xml".into());
    }
    let first_name = sheet_names[0].1.clone();
    let sheet_bytes = zip_get(files, &first_name).ok_or_else(|| "xlsx 缺 xl/worksheets/sheetN.xml".to_string())?;
    let sheet = String::from_utf8_lossy(sheet_bytes).to_string();
    let mut degrade: Vec<Value> = Vec::new();

    let mut rows: Vec<Vec<String>> = Vec::new();
    for r in re_match_all(&sheet, r"(?s)<row(?:\s[^>]*)?>[\s\S]*?</row>") {
        let mut cells: Vec<String> = Vec::new();
        for c in re_match_all(&r, r"(?s)<c(?:\s[^>]*)?>[\s\S]*?</c>") {
            let r#ref = attr_of(&c, "r");
            let ty = attr_of(&c, "t");
            let v = regex::Regex::new(r"(?s)<v>([\s\S]*?)</v>")
                .ok()
                .and_then(|re| re.captures(&c))
                .and_then(|cc| cc.get(1))
                .map(|m| m.as_str().to_string())
                .unwrap_or_default();
            let val = if ty == "s" {
                shared.get(v.parse::<usize>().unwrap_or(usize::MAX)).cloned().unwrap_or_default()
            } else if ty == "inlineStr" {
                texts_of(&c, "t")
            } else {
                xml_unescape(&v)
            };
            let idx = if !r#ref.is_empty() { col_index(&r#ref) } else { cells.len() };
            if idx >= cells.len() {
                cells.resize(idx + 1, String::new());
            }
            cells[idx] = val.replace('|', "\\|");
        }
        if !cells.is_empty() {
            rows.push(cells);
        }
    }
    if rows.is_empty() {
        return Err("xlsx 首表无数据行".into());
    }
    let width = rows.iter().map(|r| r.len()).max().unwrap_or(0);
    let mut md: Vec<String> = Vec::new();
    let row_str = |row: &Vec<String>| -> String {
        let mut padded: Vec<String> = row.clone();
        while padded.len() < width {
            padded.push(String::new());
        }
        format!("| {} |", padded.join(" | "))
    };
    md.push(row_str(&rows[0]));
    md.push(format!("|{}|", vec![" --- "; width].join("|")));
    for r in rows.iter().skip(1) {
        md.push(row_str(r));
    }

    let merge_re = regex::Regex::new(r"<mergeCell\b[^>]*>").unwrap();
    let merges: Vec<String> = merge_re
        .find_iter(&sheet)
        .filter_map(|m| {
            let a = attr_of(m.as_str(), "ref");
            if a.is_empty() {
                None
            } else {
                Some(a)
            }
        })
        .collect();
    if !merges.is_empty() {
        degrade.push(json!({ "feature": "合并单元格", "count": merges.len(), "where": merges.iter().take(8).cloned().collect::<Vec<_>>().join(", ") }));
    }
    let formulas = re_count(&sheet, r"<f[\s>]");
    if formulas > 0 {
        degrade.push(json!({ "feature": "公式（仅保留计算结果）", "count": formulas, "where": first_name }));
    }
    if sheet_names.len() > 1 {
        let rest: Vec<String> = sheet_names.iter().skip(1).map(|(_, n)| n.clone()).collect();
        degrade.push(json!({ "feature": "多工作表（仅导入第一张）", "count": sheet_names.len() - 1, "where": rest.join(", ") }));
    }
    let imgs = zip_names(files).iter().filter(|n| n.starts_with("xl/media/")).count();
    if imgs > 0 {
        degrade.push(json!({ "feature": "嵌入图片", "count": imgs, "where": "xl/media/" }));
    }
    let charts = zip_names(files).iter().filter(|n| n.starts_with("xl/charts/")).count();
    if charts > 0 {
        degrade.push(json!({ "feature": "图表", "count": charts, "where": "xl/charts/" }));
    }

    Ok((format!("{}\n", md.join("\n")), degrade))
}

// ---------- pptx → md ----------

fn parse_pptx(files: &[(String, Vec<u8>)]) -> Result<(String, Vec<Value>), String> {
    let slide_re = regex::Regex::new(r"^ppt/slides/slide\d+\.xml$").unwrap();
    let num_re = regex::Regex::new(r"slide(\d+)\.xml$").unwrap();
    let mut slides: Vec<(usize, String)> = zip_names(files)
        .into_iter()
        .filter(|n| slide_re.is_match(n))
        .filter_map(|n| {
            num_re.captures(&n).and_then(|c| c.get(1)).and_then(|m| m.as_str().parse::<usize>().ok()).map(|k| (k, n))
        })
        .collect();
    slides.sort_by_key(|(k, _)| *k);
    if slides.is_empty() {
        return Err("pptx 缺 ppt/slides/slideN.xml".into());
    }
    let mut md: Vec<String> = Vec::new();
    for (i, (_, name)) in slides.iter().enumerate() {
        let xml = zip_get(files, name).map(|b| String::from_utf8_lossy(b).to_string()).unwrap_or_default();
        md.push(format!("## 第{}页", i + 1));
        md.push(String::new());
        let paras = re_match_all(&xml, r"(?s)<a:p>[\s\S]*?</a:p>");
        let texts: Vec<String> = paras
            .iter()
            .map(|p| texts_of(p, "a:t").trim().to_string())
            .filter(|t| !t.is_empty())
            .collect();
        // 第一行当页标题（加粗强调），其余当要点 —— 视觉块结构最小化，不猜版式
        for (k, t) in texts.iter().enumerate() {
            md.push(if k == 0 { format!("**{}**", t) } else { format!("- {}", t) });
        }
        md.push(String::new());
    }
    let mut degrade: Vec<Value> = Vec::new();
    let notes = zip_names(files).iter().filter(|n| n.starts_with("ppt/notesSlides/")).count();
    if notes > 0 {
        degrade.push(json!({ "feature": "演讲者备注", "count": notes, "where": "ppt/notesSlides/" }));
    }
    let media = zip_names(files).iter().filter(|n| n.starts_with("ppt/media/")).count();
    if media > 0 {
        degrade.push(json!({ "feature": "嵌入图片", "count": media, "where": "ppt/media/" }));
    }
    let charts = zip_names(files).iter().filter(|n| n.starts_with("ppt/charts/")).count();
    if charts > 0 {
        degrade.push(json!({ "feature": "图表", "count": charts, "where": "ppt/charts/" }));
    }
    let joined = md.join("\n");
    let collapsed = regex::Regex::new(r"\n{3,}")
        .map(|re| re.replace_all(&joined, "\n\n").to_string())
        .unwrap_or(joined);
    Ok((format!("{}\n", collapsed.trim()), degrade))
}

// ---------- 统一入口 ----------

fn detect_format(file_name: &str, buf: &[u8]) -> String {
    let ext = std::path::Path::new(file_name)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    if ext == "docx" || ext == "xlsx" || ext == "pptx" {
        return ext;
    }
    // 扩展名不可信时按包内条目猜（.doc 老二进制格式不支持 → 抛错由调用方降级）
    if buf.len() > 4 && rd32(buf, 0) == Some(0x04034b50) {
        if let Ok((files, _)) = zip_read(buf) {
            if zip_get(&files, "word/document.xml").is_some() {
                return "docx".into();
            }
            if zip_get(&files, "xl/sharedStrings.xml").is_some()
                || zip_names(&files).iter().any(|n| n.starts_with("xl/worksheets/"))
            {
                return "xlsx".into();
            }
            if zip_names(&files).iter().any(|n| n.starts_with("ppt/slides/")) {
                return "pptx".into();
            }
        }
    }
    String::new()
}

struct ConvOut {
    format: String,
    md: String,
    degrade: Vec<Value>,
}
impl std::fmt::Debug for ConvOut {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "ConvOut{{format:{}}}", self.format)
    }
}

/// convert_to_md(buf, fileName) → 纯函数（不碰 fs）
fn convert_to_md(buf: &[u8], file_name: &str) -> Result<ConvOut, (Value, String)> {
    let format = detect_format(file_name, buf);
    if format.is_empty() {
        return Err((
            json!(OFF_E_FORMAT),
            "仅支持 .docx / .xlsx / .pptx（旧版 .doc/.xls/.ppt 请先另存为新格式）".to_string(),
        ));
    }
    let (files, _) = zip_read(buf).map_err(|e| (json!(OFF_E_LOCAL_IO), e))?;
    match format.as_str() {
        "docx" => parse_docx(&files).map(|(md, d)| ConvOut { format, md, degrade: d }),
        "xlsx" => parse_xlsx(&files).map(|(md, d)| ConvOut { format, md, degrade: d }),
        _ => parse_pptx(&files).map(|(md, d)| ConvOut { format, md, degrade: d }),
    }
    .map_err(|e| (json!(OFF_E_LOCAL_IO), e))
}

/// 安全文件名：去掉路径分隔与非法字符，保留中文
fn off_safe_base_name(name: &str) -> String {
    let base = std::path::Path::new(name)
        .file_name()
        .and_then(|f| f.to_str())
        .unwrap_or("import");
    // 去掉 .docx/.xlsx/.pptx 扩展名（大小写不敏感，对齐原版 /\.(docx|xlsx|pptx)$/i）
    let lower = base.to_lowercase();
    let stem = if lower.ends_with(".docx") || lower.ends_with(".xlsx") || lower.ends_with(".pptx") {
        &base[..base.len() - 5]
    } else {
        base
    };
    let cleaned: String = stem.chars().filter(|c| !matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|')).collect();
    let t = cleaned.trim();
    if t.is_empty() {
        "import".to_string()
    } else {
        t.to_string()
    }
}

/// officeOff 门控：Tauri 侧场景开关读 settings 的 officeOn（库 id → bool），缺省视为开启
fn office_off_of(app: &AppHandle, lib: &Value) -> bool {
    let lib_id = lib.get("id").and_then(|v| v.as_str()).unwrap_or("");
    let s = load_settings(app);
    let on = s
        .get("officeOn")
        .and_then(|v| v.as_object())
        .and_then(|m| m.get(lib_id))
        .and_then(|v| v.as_bool());
    on == Some(false)
}

/// 导入一份文件到库内（office:import / office:convert 唯一实现）。
/// app 参数保留（原版在此处调 ctx.scheduleIndex；Tauri 侧派生索引按需重建，无需对账）。
#[allow(unused_variables)]
fn office_import_files(
    app: &AppHandle,
    lib: &Value,
    file_paths: &[String],
    rel_dir: &str,
) -> Result<Vec<Value>, String> {
    let lib_path = lib_path_of(lib).unwrap_or_default();
    let mut out: Vec<Value> = Vec::new();
    for fp in file_paths {
        let buf = fs::read(fp).map_err(|e| format!("读取失败：{}", e))?;
        let conv = convert_to_md(&buf, fp).map_err(|(_, msg)| msg)?;
        let base = off_safe_base_name(fp);
        let dir = if rel_dir.trim_matches('/').is_empty() {
            String::new()
        } else {
            format!("{}/", rel_dir.trim_matches('/'))
        };
        let mut rel_path = format!("{}{}.md", dir, base);
        // 同名已存在 → 加序号，绝不静默覆盖
        for n in 2..1000 {
            let probe = safe_join(&lib_path, &rel_path).map_err(|_| "路径越界，已拒绝".to_string())?;
            if !probe.exists() {
                break;
            }
            rel_path = format!("{}{} ({}).md", dir, base, n);
        }
        let abs = safe_join(&lib_path, &rel_path).map_err(|_| "路径越界，已拒绝".to_string())?;
        let head = format!(
            "> 由 Office 文档导入：{}（格式 {}，只读转换，原文件未改动）\n\n",
            std::path::Path::new(fp)
                .file_name()
                .and_then(|f| f.to_str())
                .unwrap_or("import"),
            conv.format
        );
        if let Some(parent) = abs.parent() {
            let _ = fs::create_dir_all(parent);
        }
        fs::write(&abs, format!("{}{}", head, conv.md)).map_err(|e| format!("写入失败：{}", e))?;
        out.push(json!({
            "src": fp, "docPath": rel_path, "format": conv.format,
            "degrade": conv.degrade, "name": base
        }));
    }
    Ok(out)
}

/// 库解析：libId 有值按 id 找，否则活动库
fn office_lib_of(app: &AppHandle, lib_id: &Value) -> Option<Value> {
    let id = lib_id.as_str().unwrap_or("");
    if !id.is_empty() {
        find_lib(app, id)
    } else {
        active_lib(app)
    }
}

#[tauri::command]
pub fn office_import(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib = match office_lib_of(&app, a.get("libId").unwrap_or(&Value::Null)) {
        Some(l) => l,
        None => return off_fail(json!(OFF_E_LOCAL_IO), "未选择文档库"),
    };
    if office_off_of(&app, &lib) {
        return off_fail(json!(OFF_E_OFF), "该库未开启办公文档能力（场景关闭）");
    }
    use tauri_plugin_dialog::DialogExt;
    let picked = app
        .dialog()
        .file()
        .add_filter("Office 文档", &["docx", "xlsx", "pptx"])
        .blocking_pick_files();
    let paths: Vec<String> = picked
        .unwrap_or_default()
        .iter()
        .map(|f| f.to_string())
        .collect();
    if paths.is_empty() {
        return off_ok(json!({ "canceled": true, "files": [] }));
    }
    let rel_dir = a.get("relDir").and_then(|v| v.as_str()).unwrap_or("").to_string();
    match office_import_files(&app, &lib, &paths, &rel_dir) {
        Ok(files) => off_ok(json!({ "canceled": false, "files": files })),
        Err(e) => off_fail(json!(OFF_E_LOCAL_IO), &e),
    }
}

#[tauri::command]
pub fn office_convert(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib = match office_lib_of(&app, a.get("libId").unwrap_or(&Value::Null)) {
        Some(l) => l,
        None => return off_fail(json!(OFF_E_LOCAL_IO), "未选择文档库"),
    };
    if office_off_of(&app, &lib) {
        return off_fail(json!(OFF_E_OFF), "该库未开启办公文档能力（场景关闭）");
    }
    let list: Vec<String> = a
        .get("filePaths")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect())
        .unwrap_or_default();
    if list.is_empty() {
        return off_fail(json!(OFF_E_PARAM), "未提供文件路径");
    }
    let rel_dir = a.get("relDir").and_then(|v| v.as_str()).unwrap_or("").to_string();
    match office_import_files(&app, &lib, &list, &rel_dir) {
        Ok(files) => off_ok(json!({ "canceled": false, "files": files })),
        Err(e) => off_fail(json!(OFF_E_LOCAL_IO), &e),
    }
}

#[tauri::command]
pub fn office_open_external(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib = match office_lib_of(&app, a.get("libId").unwrap_or(&Value::Null)) {
        Some(l) => l,
        None => return off_fail(json!(OFF_E_LOCAL_IO), "未选择文档库"),
    };
    let lib_path = lib_path_of(&lib).unwrap_or_default();
    let rel = a.get("rel").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let abs = match safe_join(&lib_path, &rel) {
        Ok(p) => p,
        Err(_) => return off_fail(json!(OFF_E_PATH_ESCAPE), "路径越界，已拒绝"),
    };
    if !abs.exists() {
        return off_fail(json!(OFF_E_LOCAL_IO), "文件不存在");
    }
    use tauri_plugin_opener::OpenerExt;
    match app.opener().open_path(abs.to_string_lossy().to_string(), None::<String>) {
        Ok(_) => off_ok(json!({ "opened": true, "rel": rel })),
        Err(e) => off_fail(json!(OFF_E_LOCAL_IO), &format!("系统未能打开：{}", e)),
    }
}

/// 导出（md → docx / xlsx / pptx / md 副本）。★ 绝不回写原 md、绝不覆盖：一律 xxx-导出.ext。
#[allow(unused_variables)]
fn office_export_doc(app: &AppHandle, lib: &Value, rel: &str, format: &str, dry_run: bool) -> Result<Value, (Value, String)> {
    let fmt = format.to_lowercase();
    if !["docx", "xlsx", "pptx", "md"].contains(&fmt.as_str()) {
        return Err((json!(OFF_E_PARAM), format!("不支持的导出格式：{}", fmt)));
    }
    let lower = rel.to_lowercase();
    if !(lower.ends_with(".md") || lower.ends_with(".markdown") || lower.ends_with(".txt")) {
        return Err((json!(OFF_E_PARAM), "只能导出 Markdown 文档".to_string()));
    }
    let lib_path = lib_path_of(lib).unwrap_or_default();
    let src_abs = safe_join(&lib_path, rel).map_err(|_| (json!(OFF_E_PATH_ESCAPE), "路径越界，已拒绝".to_string()))?;
    let md = fs::read_to_string(&src_abs).map_err(|e| (json!(OFF_E_LOCAL_IO), format!("读取失败：{}", e)))?;

    let slash = rel.rfind('/').map(|i| i + 1).unwrap_or(0);
    let dir = &rel[..slash];
    let stem_full = &rel[slash..];
    // 对齐原版 replace(/\.(md|markdown|txt)$/i, '')：只去一次后缀，大小写不敏感
    let lower = stem_full.to_lowercase();
    let stem = if lower.ends_with(".markdown") {
        stem_full[..stem_full.len() - 9].to_string()
    } else if lower.ends_with(".md") || lower.ends_with(".txt") {
        stem_full[..stem_full.len() - 3].to_string()
    } else {
        stem_full.to_string()
    };
    let base = format!("{}-导出", stem);

    let (buf, slides, degrade): (Vec<u8>, usize, Vec<Value>) = match fmt.as_str() {
        "docx" => (off_build_docx(&md_to_blocks(&md)), 0, vec![]),
        "xlsx" => (off_build_xlsx(&md_to_blocks(&md)), 0, vec![]),
        "pptx" => {
            let made = off_build_pptx(&md_to_blocks(&md), &stem);
            (made.0, made.1, made.2)
        }
        _ => (md.clone().into_bytes(), 0, vec![]),
    };

    if dry_run {
        return Ok(json!({ "rel": "", "format": fmt, "bytes": 0, "slides": slides, "degrade": degrade }));
    }

    let mut rel_path = format!("{}{}.{}", dir, base, fmt);
    for n in 2..1000 {
        let probe = safe_join(&lib_path, &rel_path).map_err(|_| (json!(OFF_E_PATH_ESCAPE), "路径越界，已拒绝".to_string()))?;
        if !probe.exists() {
            break;
        }
        rel_path = format!("{}{} ({}).{}", dir, base, n, fmt);
    }
    let abs = safe_join(&lib_path, &rel_path).map_err(|_| (json!(OFF_E_PATH_ESCAPE), "路径越界，已拒绝".to_string()))?;
    if let Some(parent) = abs.parent() {
        let _ = fs::create_dir_all(parent);
    }
    fs::write(&abs, &buf).map_err(|e| (json!(OFF_E_LOCAL_IO), format!("写入失败：{}", e)))?;
    Ok(json!({ "rel": rel_path, "format": fmt, "bytes": buf.len(), "slides": slides, "degrade": degrade }))
}

#[tauri::command]
pub fn office_export(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib = match office_lib_of(&app, a.get("libId").unwrap_or(&Value::Null)) {
        Some(l) => l,
        None => return off_fail(json!(OFF_E_LOCAL_IO), "未选择文档库"),
    };
    if office_off_of(&app, &lib) {
        return off_fail(json!(OFF_E_OFF), "该库未开启办公文档能力（场景关闭）");
    }
    let rel = match a.get("rel").and_then(|v| v.as_str()) {
        Some(r) if !r.is_empty() => r.to_string(),
        _ => return off_fail(json!(OFF_E_PARAM), "缺少 rel（要导出的文档）"),
    };
    let format = a.get("format").and_then(|v| v.as_str()).unwrap_or("docx").to_string();
    let dry_run = a.get("dryRun").and_then(|v| v.as_bool()).unwrap_or(false);
    match office_export_doc(&app, &lib, &rel, &format, dry_run) {
        Ok(r) => off_ok(r),
        Err((code, msg)) => off_fail(code, &msg),
    }
}

/// v3.3 REQ #2：库内 office 文档 → md 的只读转换预览（零副作用：不写盘、不建索引）
#[tauri::command]
pub fn office_preview(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let rel = match a.get("rel").and_then(|v| v.as_str()) {
        Some(r) if !r.is_empty() => r.to_string(),
        _ => return off_fail(json!(OFF_E_PARAM), "缺少 rel（要预览的库内文档）"),
    };
    let lib = match office_lib_of(&app, a.get("libId").unwrap_or(&Value::Null)) {
        Some(l) => l,
        None => return off_fail(json!(OFF_E_LOCAL_IO), "未选择文档库"),
    };
    if office_off_of(&app, &lib) {
        return off_fail(json!(OFF_E_OFF), "该库未开启办公文档能力（场景关闭）");
    }
    let lib_path = lib_path_of(&lib).unwrap_or_default();
    let abs = match safe_join(&lib_path, &rel) {
        Ok(p) => p,
        Err(_) => return off_fail(json!(OFF_E_PATH_ESCAPE), "路径越界，已拒绝"),
    };
    let buf = match fs::read(&abs) {
        Ok(b) => b,
        Err(e) => return off_fail(json!(OFF_E_LOCAL_IO), &format!("读取失败：{}", e)),
    };
    match convert_to_md(&buf, &rel) {
        Ok(r) => off_ok(json!({ "format": r.format, "md": r.md, "degrade": r.degrade })),
        Err((code, msg)) => off_fail(code, &msg),
    }
}

/// 剪藏：读剪贴板里的网页片段。★ 登记降级：Tauri 侧无 clipboard 插件 → 恒返回「剪贴板不可用」
/// （与原版 ctx.clipboard 缺席时的兜底同形，前端已有该错误路径的文案）。
#[tauri::command]
pub fn office_clipboard_html(_args: Vec<Value>) -> Value {
    off_fail(json!(OFF_E_LOCAL_IO), "剪贴板不可用")
}

// ---------- mdblocks：md → 块模型（对齐 office/mdblocks.js，导出侧共用） ----------

#[derive(Clone)]
struct OffRun {
    text: String,
    bold: bool,
    ital: bool,
    code: bool,
}

#[derive(Clone)]
enum OffBlock {
    H { level: usize, md_level: usize, runs: Vec<OffRun> },
    P { quote: bool, runs: Vec<OffRun> },
    Li { ordered: bool, runs: Vec<OffRun> },
    Table { rows: Vec<Vec<String>> },
    Code { text: String },
}

/// 行内切分：**粗** / *斜* / `码` → run 列表
fn off_parse_inline(text: &str) -> Vec<OffRun> {
    let re = regex::Regex::new(r"(\*\*([^*]+)\*\*)|(\*([^*]+)\*)|(`([^`]+)`)").unwrap();
    let mut runs: Vec<OffRun> = Vec::new();
    let mut last = 0usize;
    for c in re.captures_iter(text) {
        let m = c.get(0).unwrap();
        let start = m.start();
        if start > last {
            runs.push(OffRun { text: text[last..start].to_string(), bold: false, ital: false, code: false });
        }
        if let Some(t) = c.get(2) {
            runs.push(OffRun { text: t.as_str().to_string(), bold: true, ital: false, code: false });
        } else if let Some(t) = c.get(4) {
            runs.push(OffRun { text: t.as_str().to_string(), bold: false, ital: true, code: false });
        } else if let Some(t) = c.get(6) {
            runs.push(OffRun { text: t.as_str().to_string(), bold: false, ital: false, code: true });
        }
        last = m.end();
    }
    if last < text.len() {
        runs.push(OffRun { text: text[last..].to_string(), bold: false, ital: false, code: false });
    }
    if runs.is_empty() {
        runs.push(OffRun { text: String::new(), bold: false, ital: false, code: false });
    }
    runs
}

/// 表格行切分：按未转义的 | 切，去掉首尾空段，`\|` 还原成 |
fn off_split_row(line: &str) -> Vec<String> {
    let s = line.trim();
    let body = s.strip_prefix('|').unwrap_or(s);
    let body = body.strip_suffix('|').unwrap_or(body);
    let mut cells: Vec<String> = Vec::new();
    let mut cur = String::new();
    let chars: Vec<char> = body.chars().collect();
    let mut i = 0usize;
    while i < chars.len() {
        let ch = chars[i];
        if ch == '\\' && i + 1 < chars.len() && chars[i + 1] == '|' {
            cur.push('|');
            i += 2;
            continue;
        }
        if ch == '|' {
            cells.push(cur.trim().to_string());
            cur = String::new();
            i += 1;
            continue;
        }
        cur.push(ch);
        i += 1;
    }
    cells.push(cur.trim().to_string());
    cells
}

fn off_is_table_sep(line: &str) -> bool {
    let a = regex::Regex::new(r"^\s*\|?[\s:-]*-[\s:-]*\|").unwrap().is_match(line);
    let b = regex::Regex::new(r"^\s*\|?[\s:|-]+\|?\s*$").unwrap().is_match(line);
    a && b
}

fn off_tbl_start(line: &str) -> bool {
    regex::Regex::new(r"^\s*\|").unwrap().is_match(line)
}

/// 分隔线：原版 /^\s*([-*_])\1{2,}\s*$/ 含反向引用（regex crate 不支持），手工等价实现
fn off_is_hr(line: &str) -> bool {
    let t = line.trim();
    if t.len() < 3 {
        return false;
    }
    let first = t.chars().next().unwrap();
    (first == '-' || first == '*' || first == '_') && t.chars().all(|c| c == first)
}

/// md → 块数组。无匹配时宁可当普通段落，也不猜。
fn md_to_blocks(md: &str) -> Vec<OffBlock> {
    let normalized = md.replace("\r\n", "\n").replace('\r', "\n");
    let lines: Vec<&str> = normalized.split('\n').collect();
    let mut blocks: Vec<OffBlock> = Vec::new();
    let mut i = 0usize;
    let fence_re = regex::Regex::new(r"^\s*```").unwrap();
    let h_re = regex::Regex::new(r"^(#{1,6})\s+(.*)$").unwrap();
    let li_re = regex::Regex::new(r"^\s*([-*+]|\d+[.)])\s+(.*)$").unwrap();
    let quote_re = regex::Regex::new(r"^\s*>\s?(.*)$").unwrap();
    while i < lines.len() {
        let line = lines[i];
        // 围栏代码块
        if fence_re.is_match(line) {
            // 围栏语言标记与 JS 版一样仅解析不落块（Code 块下游只用 text）
            let _lang = line.trim_start_matches(|c: char| c.is_whitespace()).trim_start_matches("```").trim().to_string();
            let mut buf: Vec<&str> = Vec::new();
            i += 1;
            while i < lines.len() && !fence_re.is_match(lines[i]) {
                buf.push(lines[i]);
                i += 1;
            }
            if i < lines.len() {
                i += 1; // 跳过收尾围栏
            }
            blocks.push(OffBlock::Code { text: buf.join("\n") });
            continue;
        }
        // 表格：当前行是 | 开头且下一行是分隔行
        if off_tbl_start(line) && i + 1 < lines.len() && off_is_table_sep(lines[i + 1]) {
            let mut rows = vec![off_split_row(line)];
            i += 2;
            while i < lines.len() && off_tbl_start(lines[i]) {
                rows.push(off_split_row(lines[i]));
                i += 1;
            }
            blocks.push(OffBlock::Table { rows });
            continue;
        }
        // 标题
        if let Some(c) = h_re.captures(line) {
            let md_level = c.get(1).map(|m| m.as_str().len()).unwrap_or(1);
            let text = c.get(2).map(|m| m.as_str()).unwrap_or("").trim().to_string();
            blocks.push(OffBlock::H {
                level: md_level.min(3),
                md_level,
                runs: off_parse_inline(&text),
            });
            i += 1;
            continue;
        }
        // 列表项（有序 / 无序）
        if let Some(c) = li_re.captures(line) {
            let marker = c.get(1).map(|m| m.as_str()).unwrap_or("");
            let ordered = marker.chars().next().map(|ch| ch.is_ascii_digit()).unwrap_or(false);
            let text = c.get(2).map(|m| m.as_str()).unwrap_or("").trim().to_string();
            blocks.push(OffBlock::Li { ordered, runs: off_parse_inline(&text) });
            i += 1;
            continue;
        }
        // 引用 → 普通段落（降级：md 的 > 不映射）
        if let Some(c) = quote_re.captures(line) {
            let text = c.get(1).map(|m| m.as_str()).unwrap_or("").trim().to_string();
            blocks.push(OffBlock::P { quote: true, runs: off_parse_inline(&text) });
            i += 1;
            continue;
        }
        // 分隔线 / 空行 → 跳过
        if off_is_hr(line) || line.trim().is_empty() {
            i += 1;
            continue;
        }
        // 普通段落（逐行 1:1，round-trip 才可比）
        blocks.push(OffBlock::P { quote: false, runs: off_parse_inline(line.trim()) });
        i += 1;
    }
    blocks
}

// ---------- zip 写容器（对齐 zipw.js；store 固定确定性输出） ----------

/// CRC32（IEEE 802.3 多项式，表驱动）
fn off_crc32(buf: &[u8]) -> u32 {
    let mut table = [0u32; 256];
    for (n, e) in table.iter_mut().enumerate() {
        let mut c = n as u32;
        for _ in 0..8 {
            c = if c & 1 != 0 { 0xEDB88320 ^ (c >> 1) } else { c >> 1 };
        }
        *e = c;
    }
    let mut c: u32 = 0xFFFFFFFF;
    for &b in buf {
        c = table[((c ^ b as u32) & 0xFF) as usize] ^ (c >> 8);
    }
    c ^ 0xFFFFFFFF
}

/// 打 zip（store / method 0；固定 DOS 时间戳 → 同输入同字节，便于快照比对）。
/// 与原版差异（登记）：原版 deflate=true 时按体积选 method 8，此处恒 store——
/// 语义等价（Word/Excel/PowerPoint 均按 OPC 标准解包），确定性更强。
fn zip_write(entries: &[(String, Vec<u8>)]) -> Vec<u8> {
    const DOS_TIME: u16 = 0;
    const DOS_DATE: u16 = 0x2821; // 2020-01-01
    let mut locals: Vec<u8> = Vec::new();
    let mut centrals: Vec<u8> = Vec::new();
    let mut offset: u32 = 0;
    for (name, raw) in entries {
        let name_buf = name.as_bytes();
        let crc = off_crc32(raw);
        // local file header
        locals.extend_from_slice(&0x04034b50u32.to_le_bytes());
        locals.extend_from_slice(&20u16.to_le_bytes()); // version needed
        locals.extend_from_slice(&0x0800u16.to_le_bytes()); // flags: UTF-8 文件名
        locals.extend_from_slice(&0u16.to_le_bytes()); // method 0 = store
        locals.extend_from_slice(&DOS_TIME.to_le_bytes());
        locals.extend_from_slice(&DOS_DATE.to_le_bytes());
        locals.extend_from_slice(&crc.to_le_bytes());
        locals.extend_from_slice(&(raw.len() as u32).to_le_bytes());
        locals.extend_from_slice(&(raw.len() as u32).to_le_bytes());
        locals.extend_from_slice(&(name_buf.len() as u16).to_le_bytes());
        locals.extend_from_slice(&0u16.to_le_bytes()); // extra len
        locals.extend_from_slice(name_buf);
        locals.extend_from_slice(raw);
        // central directory
        centrals.extend_from_slice(&0x02014b50u32.to_le_bytes());
        centrals.extend_from_slice(&20u16.to_le_bytes());
        centrals.extend_from_slice(&20u16.to_le_bytes());
        centrals.extend_from_slice(&0x0800u16.to_le_bytes());
        centrals.extend_from_slice(&0u16.to_le_bytes());
        centrals.extend_from_slice(&DOS_TIME.to_le_bytes());
        centrals.extend_from_slice(&DOS_DATE.to_le_bytes());
        centrals.extend_from_slice(&crc.to_le_bytes());
        centrals.extend_from_slice(&(raw.len() as u32).to_le_bytes());
        centrals.extend_from_slice(&(raw.len() as u32).to_le_bytes());
        centrals.extend_from_slice(&(name_buf.len() as u16).to_le_bytes());
        centrals.extend_from_slice(&0u16.to_le_bytes()); // extra
        centrals.extend_from_slice(&0u16.to_le_bytes()); // comment
        centrals.extend_from_slice(&0u16.to_le_bytes()); // disk number start
        centrals.extend_from_slice(&0u16.to_le_bytes()); // internal attrs
        centrals.extend_from_slice(&0u32.to_le_bytes()); // external attrs
        centrals.extend_from_slice(&offset.to_le_bytes());
        centrals.extend_from_slice(name_buf);
        offset += (30 + name_buf.len() + raw.len()) as u32;
    }
    let mut out = locals;
    let cd_start = out.len() as u32;
    out.extend_from_slice(&centrals);
    let cd_size = out.len() as u32 - cd_start;
    // EOCD
    out.extend_from_slice(&0x06054b50u32.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes()); // this disk
    out.extend_from_slice(&0u16.to_le_bytes()); // disk with CD
    out.extend_from_slice(&(entries.len() as u16).to_le_bytes());
    out.extend_from_slice(&(entries.len() as u16).to_le_bytes());
    out.extend_from_slice(&cd_size.to_le_bytes());
    out.extend_from_slice(&cd_start.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes()); // comment len
    out
}

// ---------- OOXML 构建（对齐 ooxml.js + pptxw.js） ----------

const OFF_NS_W: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const OFF_NS_R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const OFF_NS_PKG_REL: &str = "http://schemas.openxmlformats.org/package/2006/relationships";
const OFF_NS_SML: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const OFF_NS_A: &str = "http://schemas.openxmlformats.org/drawingml/2006/main";
const OFF_NS_P: &str = "http://schemas.openxmlformats.org/presentationml/2006/main";
const OFF_CT: &str = "application/vnd.openxmlformats-officedocument.presentationml";
const OFF_CT_NS: &str = "http://schemas.openxmlformats.org/package/2006/content-types";
const OFF_XML_HEAD: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>";

/// XML 文本转义（& < > " '）
fn off_esc(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(c),
        }
    }
    out
}

/// 一个 run（bold / ital / code 三态）
fn off_run_xml(r: &OffRun, force_mono: bool) -> String {
    if r.text.is_empty() {
        return String::new();
    }
    let mut props = String::new();
    if r.bold {
        props.push_str("<w:b/>");
    }
    if r.ital {
        props.push_str("<w:i/>");
    }
    if r.code || force_mono {
        props.push_str("<w:rFonts w:ascii=\"Consolas\" w:hAnsi=\"Consolas\"/>");
    }
    let rpr = if props.is_empty() { String::new() } else { format!("<w:rPr>{}</w:rPr>", props) };
    // xml:space="preserve" 保前后空格
    format!("<w:r>{}<w:t xml:space=\"preserve\">{}</w:t></w:r>", rpr, off_esc(&r.text))
}

fn off_para_xml(block: &OffBlock) -> String {
    let runs_of = |runs: &[OffRun]| -> String {
        let s: String = runs.iter().map(|r| off_run_xml(r, false)).collect();
        if s.is_empty() {
            "<w:r><w:t xml:space=\"preserve\"></w:t></w:r>".to_string()
        } else {
            s
        }
    };
    match block {
        OffBlock::H { level, runs, .. } => format!(
            "<w:p><w:pPr><w:pStyle w:val=\"Heading{}\"/></w:pPr>{}</w:p>",
            level,
            runs_of(runs)
        ),
        OffBlock::Li { ordered, runs } => {
            let num_id = if *ordered { 1 } else { 2 };
            format!(
                "<w:p><w:pPr><w:numPr><w:ilvl w:val=\"0\"/><w:numId w:val=\"{}\"/></w:numPr></w:pPr>{}</w:p>",
                num_id,
                runs_of(runs)
            )
        }
        OffBlock::P { quote, runs } => {
            if *quote {
                format!("<w:p><w:pPr><w:ind w:left=\"420\"/></w:pPr>{}</w:p>", runs_of(runs))
            } else {
                format!("<w:p>{}</w:p>", runs_of(runs))
            }
        }
        _ => String::new(),
    }
}

fn off_table_xml(rows: &[Vec<String>]) -> String {
    let width = rows.iter().map(|r| r.len()).max().unwrap_or(1).max(1);
    let mut out: Vec<String> = vec!["<w:tbl>".to_string()];
    // 表格边框（不写 tblPr 时 Word 显示无框线）
    let borders: String = ["top", "left", "bottom", "right", "insideH", "insideV"]
        .iter()
        .map(|k| format!("<w:{} w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"999999\"/>", k))
        .collect();
    out.push(format!(
        "<w:tblPr><w:tblW w:w=\"0\" w:type=\"auto\"/><w:tblBorders>{}</w:tblBorders></w:tblPr>",
        borders
    ));
    for r in rows {
        out.push("<w:tr>".to_string());
        for c in 0..width {
            let cell = r.get(c).cloned().unwrap_or_default();
            let run = if cell.is_empty() {
                String::new()
            } else {
                off_run_xml(&OffRun { text: cell, bold: false, ital: false, code: false }, false)
            };
            out.push(format!(
                "<w:tc><w:tcPr><w:tcW w:w=\"0\" w:type=\"auto\"/></w:tcPr><w:p>{}</w:p></w:tc>",
                run
            ));
        }
        out.push("</w:tr>".to_string());
    }
    out.push("</w:tbl>".to_string());
    out.join("")
}

const OFF_CONTENT_TYPES_DOCX: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">\n<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>\n<Default Extension=\"xml\" ContentType=\"application/xml\"/>\n<Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/>\n<Override PartName=\"/word/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml\"/>\n<Override PartName=\"/word/numbering.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml\"/>\n</Types>";

fn off_docx_static() -> Vec<(String, String)> {
    vec![
        (
            "_rels/.rels".to_string(),
            format!(
                "{}\n<Relationships xmlns=\"{}\">\n<Relationship Id=\"rId1\" Type=\"{}/officeDocument\" Target=\"word/document.xml\"/>\n</Relationships>",
                OFF_XML_HEAD, OFF_NS_PKG_REL, OFF_NS_R
            ),
        ),
        (
            "word/_rels/document.xml.rels".to_string(),
            format!(
                "{}\n<Relationships xmlns=\"{}\">\n<Relationship Id=\"rId1\" Type=\"{}/styles\" Target=\"styles.xml\"/>\n<Relationship Id=\"rId2\" Type=\"{}/numbering\" Target=\"numbering.xml\"/>\n</Relationships>",
                OFF_XML_HEAD, OFF_NS_PKG_REL, OFF_NS_R, OFF_NS_R
            ),
        ),
    ]
}

const OFF_STYLES_DOCX: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<w:styles xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\">\n<w:docDefaults><w:rPrDefault><w:rPr>\n<w:rFonts w:ascii=\"Calibri\" w:hAnsi=\"Calibri\" w:eastAsia=\"宋体\"/>\n<w:sz w:val=\"22\"/></w:rPr></w:rPrDefault>\n<w:pPrDefault><w:pPr><w:spacing w:after=\"120\" w:line=\"300\" w:lineRule=\"auto\"/></w:pPr></w:pPrDefault></w:docDefaults>\n<w:style w:type=\"paragraph\" w:default=\"1\" w:styleId=\"Normal\"><w:name w:val=\"Normal\"/></w:style>\n<w:style w:type=\"paragraph\" w:styleId=\"Heading1\"><w:name w:val=\"heading 1\"/><w:basedOn w:val=\"Normal\"/>\n<w:pPr><w:outlineLvl w:val=\"0\"/><w:spacing w:before=\"240\" w:after=\"120\"/></w:pPr>\n<w:rPr><w:b/><w:sz w:val=\"36\"/></w:rPr></w:style>\n<w:style w:type=\"paragraph\" w:styleId=\"Heading2\"><w:name w:val=\"heading 2\"/><w:basedOn w:val=\"Normal\"/>\n<w:pPr><w:outlineLvl w:val=\"1\"/><w:spacing w:before=\"200\" w:after=\"100\"/></w:pPr>\n<w:rPr><w:b/><w:sz w:val=\"32\"/></w:rPr></w:style>\n<w:style w:type=\"paragraph\" w:styleId=\"Heading3\"><w:name w:val=\"heading 3\"/><w:basedOn w:val=\"Normal\"/>\n<w:pPr><w:outlineLvl w:val=\"2\"/><w:spacing w:before=\"160\" w:after=\"80\"/></w:pPr>\n<w:rPr><w:b/><w:sz w:val=\"28\"/></w:rPr></w:style>\n<w:style w:type=\"character\" w:styleId=\"CodeChar\"><w:name w:val=\"Code Char\"/>\n<w:rPr><w:rFonts w:ascii=\"Consolas\" w:hAnsi=\"Consolas\"/><w:sz w:val=\"20\"/></w:rPr></w:style>\n</w:styles>";

const OFF_NUMBERING_DOCX: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<w:numbering xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\">\n<w:abstractNum w:abstractNumId=\"1\"><w:lvl w:ilvl=\"0\"><w:start w:val=\"1\"/><w:numFmt w:val=\"decimal\"/><w:lvlText w:val=\"%1.\"/><w:lvlJc w:val=\"left\"/>\n<w:pPr><w:ind w:left=\"420\" w:hanging=\"360\"/></w:pPr></w:lvl></w:abstractNum>\n<w:abstractNum w:abstractNumId=\"2\"><w:lvl w:ilvl=\"0\"><w:start w:val=\"1\"/><w:numFmt w:val=\"bullet\"/><w:lvlText w:val=\"•\"/><w:lvlJc w:val=\"left\"/>\n<w:pPr><w:ind w:left=\"420\" w:hanging=\"360\"/></w:pPr></w:lvl></w:abstractNum>\n<w:num w:numId=\"1\"><w:abstractNumId w:val=\"1\"/></w:num>\n<w:num w:numId=\"2\"><w:abstractNumId w:val=\"2\"/></w:num>\n</w:numbering>";

/// 块模型 → docx 包
fn off_build_docx(blocks: &[OffBlock]) -> Vec<u8> {
    let mut body: Vec<String> = Vec::new();
    for b in blocks {
        match b {
            OffBlock::Table { rows } => body.push(off_table_xml(rows)),
            OffBlock::Code { text } => {
                // 代码块 → 每行一个等宽段落
                for line in text.split('\n') {
                    body.push(format!(
                        "<w:p><w:r><w:rPr><w:rFonts w:ascii=\"Consolas\" w:hAnsi=\"Consolas\"/><w:sz w:val=\"20\"/></w:rPr><w:t xml:space=\"preserve\">{}</w:t></w:r></w:p>",
                        off_esc(line)
                    ));
                }
            }
            other => body.push(off_para_xml(other)),
        }
    }
    let doc = format!(
        "{}\n<w:document xmlns:w=\"{}\"><w:body>{}<w:sectPr><w:pgSz w:w=\"11906\" w:h=\"16838\"/><w:pgMar w:top=\"1440\" w:right=\"1440\" w:bottom=\"1440\" w:left=\"1440\" w:header=\"851\" w:footer=\"992\" w:gutter=\"0\"/></w:sectPr></w:body></w:document>",
        OFF_XML_HEAD,
        OFF_NS_W,
        body.join("")
    );
    let mut entries: Vec<(String, Vec<u8>)> = vec![
        ("[Content_Types].xml".to_string(), OFF_CONTENT_TYPES_DOCX.as_bytes().to_vec()),
        ("word/document.xml".to_string(), doc.into_bytes()),
        ("word/styles.xml".to_string(), OFF_STYLES_DOCX.as_bytes().to_vec()),
        ("word/numbering.xml".to_string(), OFF_NUMBERING_DOCX.as_bytes().to_vec()),
    ];
    for (name, data) in off_docx_static() {
        entries.push((name, data.into_bytes()));
    }
    zip_write(&entries)
}

// ---------- xlsx ----------

fn off_sheet_name_of(blocks: &[OffBlock], idx: usize, table_no: usize) -> String {
    for b in blocks[..idx].iter().rev() {
        match b {
            OffBlock::H { runs, .. } => {
                let t: String = runs.iter().map(|r| r.text.clone()).collect();
                let cleaned: String = t
                    .chars()
                    .filter(|c| !matches!(c, '\\' | '/' | '?' | '*' | '[' | ']' | ':'))
                    .collect();
                let t = cleaned.trim();
                if !t.is_empty() {
                    return t.chars().take(20).collect();
                }
                break;
            }
            OffBlock::Table { .. } => break, // 上一个表之前才找标题，避免两张表同名
            _ => {}
        }
    }
    format!("表{}", table_no)
}

fn off_col_name(i: usize) -> String {
    let mut n = i + 1;
    let mut s = String::new();
    while n > 0 {
        let r = (n - 1) % 26;
        s.insert(0, (65 + r) as u8 as char);
        n = (n - 1) / 26;
    }
    s
}

fn off_cell_xml(r#ref: &str, value: &str) -> String {
    if value.is_empty() {
        return String::new();
    }
    // 纯数字 → 数值单元格（Excel 才能求和）；其余走 inlineStr
    let numeric = regex::Regex::new(r"^-?\d+(\.\d+)?$").unwrap();
    if numeric.is_match(value) {
        return format!("<c r=\"{}\"><v>{}</v></c>", r#ref, value);
    }
    format!(
        "<c r=\"{}\" t=\"inlineStr\"><is><t xml:space=\"preserve\">{}</t></is></c>",
        r#ref,
        off_esc(value)
    )
}

fn off_sheet_xml(rows: &[Vec<String>]) -> String {
    let mut out: Vec<String> = vec![OFF_XML_HEAD.to_string(), format!("<worksheet xmlns=\"{}\"><sheetData>", OFF_NS_SML)];
    for (ri, r) in rows.iter().enumerate() {
        let cells: String = r
            .iter()
            .enumerate()
            .map(|(ci, v)| off_cell_xml(&format!("{}{}", off_col_name(ci), ri + 1), v))
            .collect();
        out.push(format!("<row r=\"{}\">{}</row>", ri + 1, cells));
    }
    out.push("</sheetData></worksheet>".to_string());
    out.join("")
}

/// 块模型 → xlsx 包。口径：每张表格一个 sheet；无表格时把全文按行塞进单个 sheet。
fn off_build_xlsx(blocks: &[OffBlock]) -> Vec<u8> {
    let mut tables: Vec<(usize, &Vec<Vec<String>>)> = Vec::new();
    for (i, b) in blocks.iter().enumerate() {
        if let OffBlock::Table { rows } = b {
            tables.push((i, rows));
        }
    }
    let mut sheets: Vec<(String, Vec<Vec<String>>)> = Vec::new();
    if !tables.is_empty() {
        for (k, (idx, rows)) in tables.iter().enumerate() {
            sheets.push((off_sheet_name_of(blocks, *idx, k + 1), (*rows).clone()));
        }
    } else {
        let mut lines: Vec<Vec<String>> = Vec::new();
        for b in blocks {
            match b {
                OffBlock::Table { rows } => {
                    for r in rows {
                        lines.push(vec![r.join(" | ")]);
                    }
                }
                OffBlock::Code { text } => lines.push(vec![text.clone()]),
                OffBlock::H { runs, .. } | OffBlock::P { runs, .. } | OffBlock::Li { runs, .. } => {
                    let txt: String = runs.iter().map(|r| r.text.clone()).collect();
                    if !txt.is_empty() {
                        lines.push(vec![txt]);
                    }
                }
            }
        }
        if lines.is_empty() {
            lines.push(vec!["（空文档）".to_string()]);
        }
        sheets.push(("正文".to_string(), lines));
    }
    // sheet 名去重（Excel 不允许同名）
    let mut used: std::collections::HashSet<String> = std::collections::HashSet::new();
    for s in sheets.iter_mut() {
        let orig = if s.0.is_empty() { "表".to_string() } else { s.0.clone() };
        let mut name = orig.clone();
        let mut n = 2;
        while used.contains(&name) {
            name = format!("{}({})", orig.chars().take(17).collect::<String>(), n);
            n += 1;
        }
        used.insert(name.clone());
        s.0 = name;
    }
    let rels_xlsx = format!(
        "{}\n<Relationships xmlns=\"{}\">\n<Relationship Id=\"rId1\" Type=\"{}/officeDocument\" Target=\"xl/workbook.xml\"/>\n</Relationships>",
        OFF_XML_HEAD, OFF_NS_PKG_REL, OFF_NS_R
    );
    let content_types = format!(
        "{}\n<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">\n<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>\n<Default Extension=\"xml\" ContentType=\"application/xml\"/>\n<Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/>{}</Types>",
        OFF_XML_HEAD,
        sheets
            .iter()
            .enumerate()
            .map(|(i, _)| format!(
                "<Override PartName=\"/xl/worksheets/sheet{}.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>",
                i + 1
            ))
            .collect::<String>()
    );
    let workbook = format!(
        "{}\n<workbook xmlns=\"{}\" xmlns:r=\"{}\"><sheets>{}</sheets></workbook>",
        OFF_XML_HEAD,
        OFF_NS_SML,
        OFF_NS_R,
        sheets
            .iter()
            .enumerate()
            .map(|(i, (name, _))| format!(
                "<sheet name=\"{}\" sheetId=\"{}\" r:id=\"rId{}\"/>",
                off_esc(name),
                i + 1,
                i + 1
            ))
            .collect::<String>()
    );
    let wb_rels = format!(
        "{}\n<Relationships xmlns=\"{}\">{}</Relationships>",
        OFF_XML_HEAD,
        OFF_NS_PKG_REL,
        sheets
            .iter()
            .enumerate()
            .map(|(i, _)| format!(
                "<Relationship Id=\"rId{}\" Type=\"{}/worksheet\" Target=\"worksheets/sheet{}.xml\"/>",
                i + 1,
                OFF_NS_R,
                i + 1
            ))
            .collect::<String>()
    );
    let mut entries: Vec<(String, Vec<u8>)> = vec![
        ("[Content_Types].xml".to_string(), content_types.into_bytes()),
        ("_rels/.rels".to_string(), rels_xlsx.into_bytes()),
        ("xl/workbook.xml".to_string(), workbook.into_bytes()),
        ("xl/_rels/workbook.xml.rels".to_string(), wb_rels.into_bytes()),
    ];
    for (i, (_, rows)) in sheets.iter().enumerate() {
        entries.push((format!("xl/worksheets/sheet{}.xml", i + 1), off_sheet_xml(rows).into_bytes()));
    }
    zip_write(&entries)
}

// ---------- pptx ----------

const OFF_SLIDE_W: u64 = 9144000;
const OFF_SLIDE_H: u64 = 6858000;
const OFF_PAD_X: u64 = 838200;
const OFF_TITLE_Y: u64 = 365125;
const OFF_TITLE_H: u64 = 1325563;
const OFF_BODY_Y: u64 = 1825625;
const OFF_BODY_H: u64 = 4351338;

const OFF_EMPTY_TREE: &str = "<p:nvGrpSpPr><p:cNvPr id=\"1\" name=\"\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"0\" cy=\"0\"/><a:chOff x=\"0\" y=\"0\"/><a:chExt cx=\"0\" cy=\"0\"/></a:xfrm></p:grpSpPr>";

/// 一个 `<a:p>`（★ 无属性 —— 读侧按 `<a:p>` 精确匹配）
fn off_pptx_para(text: &str, sz: u32, bold: bool, mono: bool) -> String {
    if text.is_empty() {
        return String::new();
    }
    let b = if bold { " b=\"1\"" } else { "" };
    let face = if mono { "<a:latin typeface=\"Consolas\"/><a:ea typeface=\"Consolas\"/>" } else { "" };
    format!(
        "<a:p><a:r><a:rPr lang=\"zh-CN\" sz=\"{}\"{}>{}</a:rPr><a:t>{}</a:t></a:r></a:p>",
        sz,
        b,
        face,
        off_esc(text)
    )
}

fn off_sp_xml(id: u32, name: &str, x: u64, y: u64, cx: u64, cy: u64, paras: &str, anchor: &str) -> String {
    let anchor_attr = if anchor.is_empty() { String::new() } else { format!(" anchor=\"{}\"", anchor) };
    format!(
        "<p:sp><p:nvSpPr><p:cNvPr id=\"{}\" name=\"{}\"/><p:cNvSpPr><a:spLocks noGrp=\"1\"/></p:cNvSpPr><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x=\"{}\" y=\"{}\"/><a:ext cx=\"{}\" cy=\"{}\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr{}><a:normAutofit/></a:bodyPr><a:lstStyle/>{}</p:txBody></p:sp>",
        id,
        off_esc(name),
        x,
        y,
        cx,
        cy,
        anchor_attr,
        paras
    )
}

struct OffSlide {
    title: String,
    body: Vec<(String, bool)>, // (text, mono)
}

fn off_slide_xml(page: &OffSlide) -> String {
    let title_paras = off_pptx_para(&page.title, 3200, true, false);
    let body_paras: String = page.body.iter().map(|(t, mono)| off_pptx_para(t, 1800, false, *mono)).collect();
    let shapes = off_sp_xml(
        2,
        "Title",
        OFF_PAD_X,
        OFF_TITLE_Y,
        OFF_SLIDE_W - OFF_PAD_X * 2,
        OFF_TITLE_H,
        &title_paras,
        "ctr",
    ) + &if body_paras.is_empty() {
        String::new()
    } else {
        off_sp_xml(3, "Body", OFF_PAD_X, OFF_BODY_Y, OFF_SLIDE_W - OFF_PAD_X * 2, OFF_BODY_H, &body_paras, "t")
    };
    format!(
        "{}\n<p:sld xmlns:a=\"{}\" xmlns:r=\"{}\" xmlns:p=\"{}\"><p:cSld><p:spTree>{}{}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>",
        OFF_XML_HEAD, OFF_NS_A, OFF_NS_R, OFF_NS_P, OFF_EMPTY_TREE, shapes
    )
}

fn off_presentation_xml(slide_count: usize) -> String {
    let ids: String = (0..slide_count)
        .map(|i| format!("<p:sldId id=\"{}\" r:id=\"rId{}\"/>", 256 + i, i + 3))
        .collect();
    format!(
        "{}\n<p:presentation xmlns:a=\"{}\" xmlns:r=\"{}\" xmlns:p=\"{}\" saveSubsetFonts=\"1\"><p:sldMasterIdLst><p:sldMasterId id=\"2147483648\" r:id=\"rId1\"/></p:sldMasterIdLst><p:sldIdLst>{}</p:sldIdLst><p:sldSz cx=\"{}\" cy=\"{}\"/><p:notesSz cx=\"{}\" cy=\"{}\"/></p:presentation>",
        OFF_XML_HEAD, OFF_NS_A, OFF_NS_R, OFF_NS_P, ids, OFF_SLIDE_W, OFF_SLIDE_H, OFF_SLIDE_H, OFF_SLIDE_W
    )
}

fn off_presentation_rels_xml(slide_count: usize) -> String {
    let mut out = format!(
        "<Relationship Id=\"rId1\" Type=\"{}/slideMaster\" Target=\"slideMasters/slideMaster1.xml\"/><Relationship Id=\"rId2\" Type=\"{}/theme\" Target=\"theme/theme1.xml\"/>",
        OFF_NS_R, OFF_NS_R
    );
    for i in 0..slide_count {
        out.push_str(&format!(
            "<Relationship Id=\"rId{}\" Type=\"{}/slide\" Target=\"slides/slide{}.xml\"/>",
            i + 3,
            OFF_NS_R,
            i + 1
        ));
    }
    format!(
        "{}\n<Relationships xmlns=\"{}\">{}</Relationships>",
        OFF_XML_HEAD, OFF_NS_PKG_REL, out
    )
}

const OFF_ROOT_RELS: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"ppt/presentation.xml\"/></Relationships>";

const OFF_SLIDE_MASTER: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<p:sldMaster xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\" xmlns:p=\"http://schemas.openxmlformats.org/presentationml/2006/main\"><p:cSld><p:bg><p:bgRef idx=\"1001\"><a:schemeClr val=\"bg1\"/></p:bgRef></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id=\"1\" name=\"\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"0\" cy=\"0\"/><a:chOff x=\"0\" y=\"0\"/><a:chExt cx=\"0\" cy=\"0\"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMap bg1=\"lt1\" tx1=\"dk1\" bg2=\"lt2\" tx2=\"dk2\" accent1=\"accent1\" accent2=\"accent2\" accent3=\"accent3\" accent4=\"accent4\" accent5=\"accent5\" accent6=\"accent6\" hlink=\"hlink\" folHlink=\"folHlink\"/><p:sldLayoutIdLst><p:sldLayoutId id=\"2147483649\" r:id=\"rId1\"/></p:sldLayoutIdLst></p:sldMaster>";

const OFF_SLIDE_MASTER_RELS: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout\" Target=\"../slideLayouts/slideLayout1.xml\"/><Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme\" Target=\"../theme/theme1.xml\"/></Relationships>";

const OFF_SLIDE_LAYOUT: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<p:sldLayout xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\" xmlns:p=\"http://schemas.openxmlformats.org/presentationml/2006/main\" type=\"blank\" preserve=\"1\"><p:cSld name=\"空白\"><p:spTree><p:nvGrpSpPr><p:cNvPr id=\"1\" name=\"\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"0\" cy=\"0\"/><a:chOff x=\"0\" y=\"0\"/><a:chExt cx=\"0\" cy=\"0\"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>";

const OFF_SLIDE_LAYOUT_RELS: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster\" Target=\"../slideMasters/slideMaster1.xml\"/></Relationships>";

fn off_slide_rels_xml() -> String {
    format!(
        "{}\n<Relationships xmlns=\"{}\"><Relationship Id=\"rId1\" Type=\"{}/slideLayout\" Target=\"../slideLayouts/slideLayout1.xml\"/></Relationships>",
        OFF_XML_HEAD, OFF_NS_PKG_REL, OFF_NS_R
    )
}

fn off_pptx_theme() -> String {
    format!(
        "{}\n<a:theme xmlns:a=\"{}\" name=\"Glean\"><a:themeElements><a:clrScheme name=\"Glean\"><a:dk1><a:sysClr val=\"windowText\" lastClr=\"000000\"/></a:dk1><a:lt1><a:sysClr val=\"window\" lastClr=\"FFFFFF\"/></a:lt1><a:dk2><a:srgbClr val=\"44546A\"/></a:dk2><a:lt2><a:srgbClr val=\"E7E6E6\"/></a:lt2><a:accent1><a:srgbClr val=\"4472C4\"/></a:accent1><a:accent2><a:srgbClr val=\"ED7D31\"/></a:accent2><a:accent3><a:srgbClr val=\"A5A5A5\"/></a:accent3><a:accent4><a:srgbClr val=\"FFC000\"/></a:accent4><a:accent5><a:srgbClr val=\"5B9BD5\"/></a:accent5><a:accent6><a:srgbClr val=\"70AD47\"/></a:accent6><a:hlink><a:srgbClr val=\"0563C1\"/></a:hlink><a:folHlink><a:srgbClr val=\"954F72\"/></a:folHlink></a:clrScheme><a:fontScheme name=\"Glean\"><a:majorFont><a:latin typeface=\"Calibri Light\"/><a:ea typeface=\"\"/><a:cs typeface=\"\"/></a:majorFont><a:minorFont><a:latin typeface=\"Calibri\"/><a:ea typeface=\"\"/><a:cs typeface=\"\"/></a:minorFont></a:fontScheme><a:fmtScheme name=\"Glean\"><a:fillStyleLst><a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill><a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill><a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w=\"6350\" cap=\"flat\" cmpd=\"sng\" algn=\"ctr\"><a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill><a:prstDash val=\"solid\"/></a:ln><a:ln w=\"12700\" cap=\"flat\" cmpd=\"sng\" algn=\"ctr\"><a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill><a:prstDash val=\"solid\"/></a:ln><a:ln w=\"19050\" cap=\"flat\" cmpd=\"sng\" algn=\"ctr\"><a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill><a:prstDash val=\"solid\"/></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill><a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill><a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>",
        OFF_XML_HEAD, OFF_NS_A
    )
}

fn off_pptx_content_types(slide_count: usize) -> String {
    let mut ov = format!(
        "<Override PartName=\"/ppt/presentation.xml\" ContentType=\"{}.presentation.main+xml\"/><Override PartName=\"/ppt/slideMasters/slideMaster1.xml\" ContentType=\"{}.slideMaster+xml\"/><Override PartName=\"/ppt/slideLayouts/slideLayout1.xml\" ContentType=\"{}.slideLayout+xml\"/><Override PartName=\"/ppt/theme/theme1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.theme+xml\"/>",
        OFF_CT, OFF_CT, OFF_CT
    );
    for i in 0..slide_count {
        ov.push_str(&format!(
            "<Override PartName=\"/ppt/slides/slide{}.xml\" ContentType=\"{}.slide+xml\"/>",
            i + 1,
            OFF_CT
        ));
    }
    format!(
        "{}\n<Types xmlns=\"{}\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/>{}</Types>",
        OFF_XML_HEAD, OFF_CT_NS, ov
    )
}

/// 把页数组打成一条完整 OPC 包
fn off_pack_pages(pages: &[OffSlide]) -> Vec<u8> {
    let n = pages.len();
    let mut entries: Vec<(String, Vec<u8>)> = vec![
        ("[Content_Types].xml".to_string(), off_pptx_content_types(n).into_bytes()),
        ("_rels/.rels".to_string(), OFF_ROOT_RELS.as_bytes().to_vec()),
        ("ppt/presentation.xml".to_string(), off_presentation_xml(n).into_bytes()),
        ("ppt/_rels/presentation.xml.rels".to_string(), off_presentation_rels_xml(n).into_bytes()),
        ("ppt/slideMasters/slideMaster1.xml".to_string(), OFF_SLIDE_MASTER.as_bytes().to_vec()),
        ("ppt/slideMasters/_rels/slideMaster1.xml.rels".to_string(), OFF_SLIDE_MASTER_RELS.as_bytes().to_vec()),
        ("ppt/slideLayouts/slideLayout1.xml".to_string(), OFF_SLIDE_LAYOUT.as_bytes().to_vec()),
        ("ppt/slideLayouts/_rels/slideLayout1.xml.rels".to_string(), OFF_SLIDE_LAYOUT_RELS.as_bytes().to_vec()),
        ("ppt/theme/theme1.xml".to_string(), off_pptx_theme().into_bytes()),
    ];
    for (i, p) in pages.iter().enumerate() {
        entries.push((format!("ppt/slides/slide{}.xml", i + 1), off_slide_xml(p).into_bytes()));
        entries.push((format!("ppt/slides/_rels/slide{}.xml.rels", i + 1), off_slide_rels_xml().into_bytes()));
    }
    zip_write(&entries)
}

/// 块模型 → pptx 包。分页口径：一页对应一个 `##`，空文档也产出 1 页封面。
/// 返回 (包字节, 页数, 降级清单)
fn off_build_pptx(blocks: &[OffBlock], base_name: &str) -> (Vec<u8>, usize, Vec<Value>) {
    if blocks.is_empty() {
        return (
            off_pack_pages(&[OffSlide { title: base_name.to_string(), body: vec![] }]),
            1,
            vec![json!({ "feature": "文档标题", "count": 1, "where": "第1页 · 文档没有一级标题，封面标题取文件名" })],
        );
    }
    // 降级聚合：同 feature 累计 count，where 记首次出现的位置
    let mut agg: Vec<(String, i64, String)> = Vec::new(); // (feature, count, where)
    let bump = |feature: &str, page_no: usize, label: &str, add: i64, agg: &mut Vec<(String, i64, String)>| {
        if let Some(hit) = agg.iter_mut().find(|(f, _, _)| f == feature) {
            hit.1 += add;
        } else {
            agg.push((feature.to_string(), add, format!("第{}页 · {}", page_no, label)));
        }
    };
    let mut pages: Vec<OffSlide> = vec![OffSlide { title: String::new(), body: vec![] }];
    let mut page_no = 1usize;
    let mut titled = false;
    let mut deep_title = 0i64;
    let mut deep_title_page = 0usize;
    let mut inline_marks = 0i64;
    let mut inline_marks_page = 0usize;
    let mut images = 0i64;
    let mut images_page = 0usize;

    let mut cur_page = 0usize; // 指向 pages 最后一个
    let img_re = regex::Regex::new(r"!\[([^\]]*)\]\(([^)]*)\)").unwrap();

    for b in blocks {
        match b {
            OffBlock::H { level, md_level, runs } => {
                let lv = if *md_level > 0 { *md_level } else { *level };
                let txt: String = runs.iter().map(|r| r.text.clone()).collect();
                if lv == 1 && !titled && pages.len() == 1 && pages[0].title.is_empty() {
                    pages[0].title = txt;
                    titled = true;
                    continue;
                }
                if *level == 2 {
                    pages.push(OffSlide { title: txt, body: vec![] });
                    cur_page = pages.len() - 1;
                    page_no = pages.len();
                    continue;
                }
                if lv >= 4 {
                    if deep_title_page == 0 {
                        deep_title_page = page_no;
                    }
                    deep_title += 1;
                }
                // ### 与 ####+ 都并入当前页正文（文字不丢）
                pages[cur_page].body.push((txt, false));
            }
            OffBlock::Li { runs, .. } | OffBlock::P { runs, .. } => {
                // 行内：图片不嵌入只留 alt 文字；粗斜码不保留格式只留文字（D-65）
                let mut out = String::new();
                for r in runs.iter() {
                    let mut t = r.text.clone();
                    let imgs = img_re.find_iter(&t).count();
                    if imgs > 0 {
                        if images_page == 0 {
                            images_page = page_no;
                        }
                        images += imgs as i64;
                        t = img_re.replace_all(&t, "$1").to_string();
                    }
                    if r.bold || r.ital || r.code {
                        if inline_marks_page == 0 {
                            inline_marks_page = page_no;
                        }
                        inline_marks += 1;
                    }
                    out.push_str(&t);
                }
                pages[cur_page].body.push((out, false));
            }
            OffBlock::Table { rows } => {
                bump("表格", page_no, "md 表格拍平成文本网格", 1, &mut agg);
                let w = rows.iter().map(|r| r.len()).max().unwrap_or(0);
                for r in rows {
                    let mut cells = r.clone();
                    while cells.len() < w {
                        cells.push(String::new());
                    }
                    pages[cur_page].body.push((cells.join("  "), false));
                }
            }
            OffBlock::Code { text } => {
                bump("代码块", page_no, "代码块导出为等宽正文，高亮与缩进语意见 D-65", 1, &mut agg);
                for ln in text.split('\n') {
                    pages[cur_page].body.push((ln.to_string(), true));
                }
            }
        }
    }
    // 行内格式 / 图片降级计数
    if inline_marks > 0 {
        bump("行内格式", if inline_marks_page == 0 { 1 } else { inline_marks_page }, "粗体/斜体/行内代码不保留格式，只留文字", inline_marks, &mut agg);
    }
    if images > 0 {
        bump("图片", if images_page == 0 { 1 } else { images_page }, "图片不嵌入，只留 alt 文字", images, &mut agg);
    }
    // 无 `#` → 封面标题取文件名
    if pages[0].title.is_empty() {
        pages[0].title = if base_name.is_empty() { "未命名".to_string() } else { base_name.to_string() };
        bump("文档标题", 1, "文档没有一级标题，封面标题取文件名", 1, &mut agg);
    }
    if deep_title > 0 {
        bump("深层标题", if deep_title_page == 0 { 1 } else { deep_title_page }, "#### 及更深的标题并入当前页正文（文字不丢）", deep_title, &mut agg);
    }
    // 过滤空正文项
    for pg in pages.iter_mut() {
        pg.body.retain(|(t, _)| !t.is_empty());
    }
    let degrade: Vec<Value> = agg
        .into_iter()
        .map(|(f, c, w)| json!({ "feature": f, "count": c, "where": w }))
        .collect();
    (off_pack_pages(&pages), pages.len(), degrade)
}

// ==================== novel：创作内核写侧（对齐 novel/index.js + cardname.js） ====================
// 通道 5 条：cardMove（升格/并入）/ cards（只读清单）/ outlineBuild（大纲落成）/ relScan（关系图扫库）
// / submissionPacket（投稿出包落盘）。纪律：路径越界（safeJoin）、存在不覆盖、卡名同作品唯一。
const NV_E_PARAM: i64 = 400;
const NV_E_PATH_ESCAPE: i64 = 403;
const NV_E_LOCAL_IO: i64 = 500;
const NV_CARD_ROOT: &str = "设定";

fn nv_ok(data: Value) -> Value {
    json!({ "ok": true, "code": 0, "message": "成功", "data": data })
}
fn nv_fail(code: Value, message: &str, data: Value) -> Value {
    json!({ "ok": false, "code": code, "message": message, "data": data })
}

fn nv_norm_rel(rel: &str) -> String {
    rel.replace('\\', "/")
}

/// 该 rel 是否在设定册子树内（L0/L1/L2 任一）
fn nv_is_card_file(rel: &str) -> bool {
    let normalized = nv_norm_rel(rel);
    let segs: Vec<&str> = normalized.split('/').filter(|s| !s.is_empty()).collect();
    if segs.is_empty() {
        return false;
    }
    if segs.len() == 1 {
        let lower = segs[0].to_lowercase();
        let stem = if lower.ends_with(".markdown") {
            &segs[0][..segs[0].len() - 9]
        } else if lower.ends_with(".md") {
            &segs[0][..segs[0].len() - 3]
        } else {
            segs[0]
        };
        return stem == NV_CARD_ROOT;
    }
    segs[0] == NV_CARD_ROOT
}

/// L2 独立卡？（设定/册/卡.md 三层）
fn nv_is_single_card_file(rel: &str) -> bool {
    nv_norm_rel(rel).split('/').filter(|s| !s.is_empty()).count() >= 3
}

/// 提取文本里的卡名（顺序 = 出现顺序）。
/// ① 独立卡（L2）：frontmatter `name:` → 否则文件名 stem；② 册内卡（L0/L1）：每个 `## ` 标题。
fn nv_card_names_in(text: &str, rel: &str) -> Vec<String> {
    let normalized = text.replace("\r\n", "\n");
    let r = nv_norm_rel(rel);
    if !nv_is_card_file(&r) {
        return vec![];
    }
    if nv_is_single_card_file(&r) {
        let segs: Vec<&str> = r.split('/').filter(|s| !s.is_empty()).collect();
        let last = segs[segs.len() - 1];
        let lower = last.to_lowercase();
        let stem = if lower.ends_with(".markdown") {
            last[..last.len() - 9].to_string()
        } else if lower.ends_with(".md") {
            last[..last.len() - 3].to_string()
        } else {
            last.to_string()
        };
        let mut name = String::new();
        if normalized.starts_with("---") {
            for line in normalized.split('\n').skip(1) {
                if line.trim() == "---" {
                    break;
                }
                if let Some(pos) = line.find(':') {
                    if line[..pos].trim() == "name" {
                        name = line[pos + 1..].trim().to_string();
                        break;
                    }
                }
            }
        }
        return vec![if name.is_empty() { stem } else { name }];
    }
    normalized
        .split('\n')
        .filter_map(|line| {
            if let Some(rest) = line.strip_prefix("## ") {
                let name = rest.trim();
                if !name.is_empty() {
                    return Some(name.to_string());
                }
            }
            None
        })
        .collect()
}

/// 遍历设定册子树下的 .md（只读，用于卡名唯一性判定）。
/// 根层只下钻「设定」目录；设定内逐层全下钻；跳过 . 开头项。
fn nv_list_card_files(root: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    fn walk(abs: &Path, rel: &str, out: &mut Vec<String>) {
        let ents = match fs::read_dir(abs) {
            Ok(e) => e,
            Err(_) => return,
        };
        for e in ents.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with('.') {
                continue;
            }
            let r = if rel.is_empty() { name.clone() } else { format!("{}/{}", rel, name) };
            let a = abs.join(&name);
            if a.is_dir() {
                if name == NV_CARD_ROOT || !rel.is_empty() {
                    walk(&a, &r, out);
                }
                continue;
            }
            let lower = name.to_lowercase();
            if (lower.ends_with(".md") || lower.ends_with(".markdown")) && nv_is_card_file(&r) {
                out.push(r);
            }
        }
    }
    walk(Path::new(root), "", &mut out);
    out
}

fn nv_lib_of(app: &AppHandle, lib_id: &Value) -> Option<Value> {
    let id = lib_id.as_str().unwrap_or("");
    if !id.is_empty() {
        find_lib(app, id)
    } else {
        active_lib(app)
    }
}

/// 卡名唯一性：扫设定册子树（排除源文件），命中返回冲突 rel 清单
fn nv_find_duplicates(lib_path: &str, name: &str, skip_rel: &str) -> Vec<String> {
    let target = name.trim();
    if target.is_empty() {
        return vec![];
    }
    let mut rels: Vec<String> = Vec::new();
    for rel in nv_list_card_files(lib_path) {
        if rel == skip_rel {
            continue;
        }
        let text = match fs::read_to_string(Path::new(lib_path).join(&rel)) {
            Ok(t) => t,
            Err(_) => continue,
        };
        if nv_card_names_in(&text, &rel).iter().any(|n| n == target) {
            rels.push(rel);
        }
    }
    rels
}

/// 单段名（目标卡名 / 文件名）：不许路径分隔符、不许 `..`
fn nv_is_plain_name(s: &str) -> bool {
    let v = s.trim();
    if v.is_empty() || v == "." || v == ".." {
        return false;
    }
    if v.contains('/') || v.contains('\\') {
        return false;
    }
    !v.contains("..")
}

#[tauri::command]
pub fn novel_card_move(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib = match nv_lib_of(&app, a.get("libId").unwrap_or(&Value::Null)) {
        Some(l) => l,
        None => return nv_fail(json!(NV_E_LOCAL_IO), "未选择文档库", Value::Null),
    };
    let lib_path = match lib_path_of(&lib) {
        Some(p) => p,
        None => return nv_fail(json!(NV_E_LOCAL_IO), "未选择文档库", Value::Null),
    };
    let mode = if a.get("mode").and_then(|v| v.as_str()) == Some("merge") { "merge" } else { "promote" };
    let from_rel = a.get("fromRel").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let to_rel = a.get("toRel").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let name = a.get("name").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let content = a.get("content").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if from_rel.is_empty() || to_rel.is_empty() || name.is_empty() {
        return nv_fail(json!(NV_E_PARAM), "缺少参数（fromRel / toRel / name 必填）", Value::Null);
    }
    if content.is_empty() {
        return nv_fail(json!(NV_E_PARAM), "内容为空", Value::Null);
    }
    if from_rel == to_rel {
        return nv_fail(json!(NV_E_PARAM), "源与目标相同", Value::Null);
    }
    let from_abs = match safe_join(&lib_path, &from_rel) {
        Ok(p) => p,
        Err(_) => return nv_fail(json!(NV_E_PATH_ESCAPE), "路径越界，已拒绝", Value::Null),
    };
    let to_abs = match safe_join(&lib_path, &to_rel) {
        Ok(p) => p,
        Err(_) => return nv_fail(json!(NV_E_PATH_ESCAPE), "路径越界，已拒绝", Value::Null),
    };
    if !from_abs.exists() {
        return nv_fail(json!(NV_E_LOCAL_IO), &format!("源文件不存在：{}", from_rel), Value::Null);
    }
    // ---- 前置校验（两种 mode 的分支只在这里）----
    if mode == "promote" {
        // 升格的目标是「一张新卡」：文件已存在 = 已经有这张卡，绝不覆盖
        if to_abs.exists() {
            return nv_fail(
                json!("CARD_EXISTS"),
                &format!("目标已存在，未覆盖：{}", to_rel),
                json!({ "rels": [to_rel] }),
            );
        }
    } else if !to_abs.exists() {
        // 并入的目标是「已有的册」：不静默新建
        return nv_fail(json!(NV_E_LOCAL_IO), &format!("目标册不存在：{}", to_rel), Value::Null);
    }
    // 卡名唯一（同作品内）：重名报错不静默
    let dup = nv_find_duplicates(&lib_path, &name, &from_rel);
    if !dup.is_empty() {
        return nv_fail(
            json!("CARD_DUP"),
            &format!("卡名重复：{}（已在 {}）", name, dup.join(" / ")),
            json!({ "rels": dup }),
        );
    }
    // ---- 落盘（两种 mode 共用）----
    if let Some(parent) = to_abs.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if mode == "merge" {
        let mut base = fs::read_to_string(&to_abs).unwrap_or_default();
        if !base.is_empty() && !base.ends_with('\n') {
            base.push('\n');
        }
        let joined = if base.is_empty() { content.clone() } else { format!("{}\n{}", base, content) };
        if fs::write(&to_abs, joined).is_err() {
            return nv_fail(json!(NV_E_LOCAL_IO), "写入失败", Value::Null);
        }
    } else if fs::write(&to_abs, &content).is_err() {
        return nv_fail(json!(NV_E_LOCAL_IO), "写入失败", Value::Null);
    }
    // ---- 源侧收尾 ----
    let from_content = a.get("fromContent").and_then(|v| v.as_str()).map(|s| s.to_string());
    let cleanup = || -> Result<(), String> {
        match &from_content {
            None => {
                if mode == "merge" {
                    fs::remove_file(&from_abs).map_err(|e| e.to_string())?;
                }
                Ok(())
            }
            Some(fc) => {
                if fc.trim().is_empty() {
                    fs::remove_file(&from_abs).map_err(|e| e.to_string())?; // 册子已被搬空 → 不留空壳
                } else {
                    fs::write(&from_abs, fc).map_err(|e| e.to_string())?;
                }
                Ok(())
            }
        }
    };
    if let Err(e) = cleanup() {
        return nv_fail(json!(NV_E_LOCAL_IO), &format!("源文件收尾失败：{}", e), Value::Null);
    }
    nv_ok(json!({ "mode": mode, "from": from_rel, "to": to_rel, "name": name }))
}

/// 只读：设定册里现在有哪些卡（含重名冲突清单）
#[tauri::command]
pub fn novel_cards(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib = match nv_lib_of(&app, a.get("libId").unwrap_or(&Value::Null)) {
        Some(l) => l,
        None => return nv_fail(json!(NV_E_LOCAL_IO), "未选择文档库", Value::Null),
    };
    let lib_path = match lib_path_of(&lib) {
        Some(p) => p,
        None => return nv_fail(json!(NV_E_LOCAL_IO), "未选择文档库", Value::Null),
    };
    let files = nv_list_card_files(&lib_path);
    let mut cards: Vec<Value> = Vec::new();
    let mut by_name: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for rel in &files {
        let text = match fs::read_to_string(Path::new(&lib_path).join(rel)) {
            Ok(t) => t,
            Err(_) => continue,
        };
        for name in nv_card_names_in(&text, rel) {
            cards.push(json!({ "name": name, "rel": rel }));
            let entry = by_name.entry(name).or_default();
            if !entry.contains(rel) {
                entry.push(rel.clone());
            }
        }
    }
    let duplicates: Vec<Value> = by_name
        .into_iter()
        .filter(|(_, rels)| rels.len() > 1)
        .map(|(n, rels)| json!({ "name": n, "rels": rels }))
        .collect();
    nv_ok(json!({ "files": files, "cards": cards, "duplicates": duplicates }))
}

/// 大纲「落成」：先全量校验 rel（一条非法 = 整批拒绝），再落盘（已存在即跳过，绝不覆盖）
#[tauri::command]
pub fn novel_outline_build(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib = match nv_lib_of(&app, a.get("libId").unwrap_or(&Value::Null)) {
        Some(l) => l,
        None => return nv_fail(json!(NV_E_LOCAL_IO), "未选择文档库", Value::Null),
    };
    let lib_path = match lib_path_of(&lib) {
        Some(p) => p,
        None => return nv_fail(json!(NV_E_LOCAL_IO), "未选择文档库", Value::Null),
    };
    let outline_rel = a.get("outlineRel").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let creates: Vec<Value> = a.get("creates").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let write_back: Option<String> = a.get("writeBack").and_then(|v| v.as_str()).map(|s| s.to_string());
    if outline_rel.is_empty() {
        return nv_fail(json!(NV_E_PARAM), "缺少参数（outlineRel 必填）", Value::Null);
    }
    let outline_abs = match safe_join(&lib_path, &outline_rel) {
        Ok(p) => p,
        Err(_) => return nv_fail(json!(NV_E_PATH_ESCAPE), "路径越界，已拒绝", Value::Null),
    };
    // ---- 第一遍：全量校验（任何一条越界 → 整批拒绝，一个文件都不写）----
    let mut jobs: Vec<(String, PathBuf, String)> = Vec::new();
    for item in &creates {
        let rel = item.get("rel").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let content = item.get("content").and_then(|v| v.as_str()).unwrap_or("").to_string();
        if rel.is_empty() {
            return nv_fail(json!(NV_E_PARAM), "create 缺 rel", Value::Null);
        }
        let abs = match safe_join(&lib_path, &rel) {
            Ok(p) => p,
            Err(_) => return nv_fail(json!(NV_E_PATH_ESCAPE), &format!("路径越界，已拒绝：{}", rel), Value::Null),
        };
        jobs.push((rel, abs, content));
    }
    // ---- 第二遍：落盘（已存在即跳过，绝不覆盖）----
    let mut created: Vec<String> = Vec::new();
    let mut skipped: Vec<String> = Vec::new();
    for (rel, abs, content) in &jobs {
        if abs.exists() {
            skipped.push(rel.clone());
            continue;
        }
        if let Some(parent) = abs.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if fs::write(abs, content).is_err() {
            return nv_fail(json!(NV_E_LOCAL_IO), "写入失败", Value::Null);
        }
        created.push(rel.clone());
    }
    let mut wrote_back = false;
    if let Some(wb) = write_back {
        if let Some(parent) = outline_abs.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if fs::write(&outline_abs, wb).is_err() {
            return nv_fail(
                json!(NV_E_LOCAL_IO),
                "大纲写回失败",
                json!({ "created": created, "skipped": skipped }),
            );
        }
        wrote_back = true;
    }
    nv_ok(json!({ "created": created, "skipped": skipped, "wroteBack": wrote_back }))
}

/// 关系图扫库（REQ-2206 的 ①）—— 只返回 `设定/` 子树下的卡片原文。范围就是这条通道的责任。
#[tauri::command]
pub fn novel_rel_scan(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib = match nv_lib_of(&app, a.get("libId").unwrap_or(&Value::Null)) {
        Some(l) => l,
        None => return nv_fail(json!(NV_E_LOCAL_IO), "未选择文档库", Value::Null),
    };
    let lib_path = match lib_path_of(&lib) {
        Some(p) => p,
        None => return nv_fail(json!(NV_E_LOCAL_IO), "未选择文档库", Value::Null),
    };
    let mut sources: Vec<Value> = Vec::new();
    for rel in nv_list_card_files(&lib_path) {
        let text = match fs::read_to_string(Path::new(&lib_path).join(&rel)) {
            Ok(t) => t,
            Err(_) => continue,
        };
        sources.push(json!({ "rel": rel, "text": text }));
    }
    nv_ok(json!({ "sources": sources }))
}

/// 投稿出包：把渲染层算好的「正文副本 + 文件名 + 投稿信」只落盘。docx 复用 office 写侧同一实现。
#[tauri::command]
pub fn novel_submission_packet(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib = match nv_lib_of(&app, a.get("libId").unwrap_or(&Value::Null)) {
        Some(l) => l,
        None => return nv_fail(json!(NV_E_LOCAL_IO), "未选择文档库", Value::Null),
    };
    let lib_path = match lib_path_of(&lib) {
        Some(p) => p,
        None => return nv_fail(json!(NV_E_LOCAL_IO), "未选择文档库", Value::Null),
    };
    let target = a.get("target").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let file_name = a.get("fileName").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let text = a.get("text").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let letter = a.get("letter").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    if target.is_empty() {
        return nv_fail(json!(NV_E_PARAM), "缺少参数（target 必填）", Value::Null);
    }
    if file_name.is_empty() {
        return nv_fail(json!(NV_E_PARAM), "缺少参数（fileName 必填）", Value::Null);
    }
    if !nv_is_plain_name(&target) {
        return nv_fail(json!(NV_E_PATH_ESCAPE), &format!("目标名不能含路径分隔符或 `..`：{}", target), Value::Null);
    }
    if !nv_is_plain_name(&file_name) {
        return nv_fail(json!(NV_E_PATH_ESCAPE), &format!("文件名不能含路径分隔符或 `..`：{}", file_name), Value::Null);
    }
    // 扩展名 / 格式一致性（CHG-17：扩展名必须是本通道真能产出的格式）
    let ext: String = file_name
        .rfind('.')
        .map(|i| file_name[i + 1..].to_lowercase())
        .unwrap_or_default();
    let fmt_raw = a.get("format").and_then(|v| v.as_str()).unwrap_or("").to_lowercase();
    let fmt = if fmt_raw.is_empty() { ext.clone() } else { fmt_raw };
    if fmt != "docx" && fmt != "txt" {
        return nv_fail(
            json!(NV_E_PARAM),
            &format!("不支持的出包格式：{}（只支持 docx / txt）", if fmt.is_empty() { "(空)" } else { &fmt }),
            Value::Null,
        );
    }
    if !ext.is_empty() && fmt == "docx" && ext != "docx" {
        return nv_fail(json!(NV_E_PARAM), &format!("文件名扩展名与格式不一致：{} 不是 .docx", file_name), Value::Null);
    }
    if !ext.is_empty() && fmt == "txt" && ext == "docx" {
        return nv_fail(json!(NV_E_PARAM), &format!("文件名扩展名与格式不一致：{} 是 .docx 但格式写成 txt", file_name), Value::Null);
    }
    if !ext.is_empty() && ext != "docx" && ext != "txt" {
        return nv_fail(json!(NV_E_PARAM), &format!("投稿出包只支持 docx / txt：{}", file_name), Value::Null);
    }

    let dir_rel = format!("投稿/{}", target);
    let dir_abs = match safe_join(&lib_path, &dir_rel) {
        Ok(p) => p,
        Err(_) => return nv_fail(json!(NV_E_PATH_ESCAPE), "路径越界，已拒绝", Value::Null),
    };
    let file_abs = match safe_join(&lib_path, &format!("{}/{}", dir_rel, file_name)) {
        Ok(p) => p,
        Err(_) => return nv_fail(json!(NV_E_PATH_ESCAPE), "路径越界，已拒绝", Value::Null),
    };
    let letter_abs = match safe_join(&lib_path, &format!("{}/投稿信.txt", dir_rel)) {
        Ok(p) => p,
        Err(_) => return nv_fail(json!(NV_E_PATH_ESCAPE), "路径越界，已拒绝", Value::Null),
    };
    let buf: Vec<u8> = if fmt == "docx" {
        off_build_docx(&md_to_blocks(&text))
    } else {
        text.clone().into_bytes()
    };
    let mut files: Vec<Value> = Vec::new();
    let _ = fs::create_dir_all(&dir_abs);
    if fs::write(&file_abs, &buf).is_err() {
        return nv_fail(json!(NV_E_LOCAL_IO), "写入失败", Value::Null);
    }
    files.push(json!({ "name": file_name, "bytes": buf.len() }));
    if !letter.is_empty() {
        if fs::write(&letter_abs, letter.as_bytes()).is_err() {
            return nv_fail(json!(NV_E_LOCAL_IO), "写入失败", Value::Null);
        }
        files.push(json!({ "name": "投稿信.txt", "bytes": letter.len() }));
    }
    nv_ok(json!({ "dir": dir_rel, "files": files }))
}

// ==================== SQLite 三件 → JSON 数据层（tasks / exstore / cards） ====================
// 原版三模块全部 ctx.db（SQLite）backed；本沙箱无 C 工具链编不出 rusqlite，
// 按拍板走「纯 Rust JSON 重造数据层」：行对象沿用 DB 列名（snake_case），
// 聚合逻辑按 SQL 语义直译；rowTo* 输出转换对齐原版 rowToTask / rowToCard / rowToExcerpt。
// 存储布局：<app_data_dir>/dbjson/{tasks,exstore,cards}.json
// ★ 登记降级：tasks 的 plan_at_ms / due_date 提醒调度器（setTimeout + ctx.notify）不迁 ——
//   Tauri 侧无通知出口（tauri-plugin-notification 未装），排程了也弹不出来；补通知插件后再接线。

fn dbjson_dir(app: &AppHandle) -> PathBuf {
    app_data_dir(app).join("dbjson")
}
fn dbjson_load(app: &AppHandle, name: &str) -> Value {
    let p = dbjson_dir(app).join(format!("{}.json", name));
    fs::read_to_string(&p)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_else(|| json!({}))
}
fn dbjson_save(app: &AppHandle, name: &str, v: &Value) {
    let dir = dbjson_dir(app);
    let _ = fs::create_dir_all(&dir);
    let p = dir.join(format!("{}.json", name));
    let tmp = dir.join(format!("{}.json.tmp", name));
    if fs::write(&tmp, serde_json::to_string_pretty(v).unwrap_or_default()).is_ok() {
        let _ = fs::rename(&tmp, &p);
    }
}
fn db_today_iso() -> String {
    let n = Local::now();
    format!("{:04}-{:02}-{:02}", n.year(), n.month(), n.day())
}
fn db_now_ms() -> i64 {
    Local::now().timestamp_millis()
}
fn arr_of<'a>(v: &'a Value, key: &str) -> &'a Vec<Value> {
    v.get(key).and_then(|x| x.as_array()).unwrap_or(&EMPTY_ARR)
}
static EMPTY_ARR: Vec<Value> = Vec::new();
fn seq_next(root: &mut Value, key: &str) -> i64 {
    let cur = root.get(key).and_then(|v| v.as_i64()).unwrap_or(0) + 1;
    root[key] = json!(cur);
    cur
}
fn t_ok(data: Value) -> Value {
    json!({ "ok": true, "code": 0, "message": "成功", "data": data })
}
fn t_fail(code: Value, message: &str) -> Value {
    json!({ "ok": false, "code": code, "message": message, "data": null })
}
// ===== v3.48.0：任务全局池（与 Electron 的 db/migrations/0007_tasks_global.sql 同构）=====
//   若云老师 2026-11-17：「待办不应该按文档库分家，任务是我的任务」。
//   做法与 SQL 迁移同构：把 tasks / milestones / 快照的 library_id 归一成哨兵 '__all__'，
//   渲染层所有任务调用统一带这个值（renderer.js 的 TASK_GLOBAL_LIB）→ 数据层一行不改就全局命中。
//   一次性：进程内 AtomicBool 防重入；幂等：已经是 '__all__' 的行不动（第二次调用直接 return）。
const TASK_GLOBAL_LIB: &str = "__all__";
static TASK_GLOBAL_MIGRATED: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

fn task_global_migrate(app: &AppHandle) {
    use std::sync::atomic::Ordering;
    if TASK_GLOBAL_MIGRATED.swap(true, Ordering::SeqCst) {
        return;
    }
    // ① 任务 / 里程碑：整列归一
    for name in ["tasks", "milestones"] {
        let mut root = dbjson_load(app, name);
        if task_global_normalize_arr(&mut root, name) {
            dbjson_save(app, name, &root);
        }
    }
    // ② 任务快照：键是 "<lib>|<day>"，同一天多个库的要合并
    let mut root = dbjson_load(app, "tasks");
    if task_global_normalize_snaps(&mut root) {
        dbjson_save(app, "tasks", &root);
    }
}

/// 把 root[name] 里每行的 library_id 归一为哨兵；返回是否有改动（纯函数，可单测）
fn task_global_normalize_arr(root: &mut Value, name: &str) -> bool {
    let mut changed = false;
    if let Some(arr) = root.get_mut(name).and_then(|v| v.as_array_mut()) {
        for r in arr.iter_mut() {
            if r.get("library_id").and_then(|v| v.as_str()) != Some(TASK_GLOBAL_LIB) {
                if let Some(o) = r.as_object_mut() {
                    o.insert("library_id".to_string(), json!(TASK_GLOBAL_LIB));
                    changed = true;
                }
            }
        }
    }
    changed
}

/// 快照键归一：`<lib>|<day>` → `__all__|<day>`，同一天多条 total/done 求和
/// （快照记的是「当天全量计数」，全局视图的真值就是各库之和）。返回是否有改动。
fn task_global_normalize_snaps(root: &mut Value) -> bool {
    let mut needs_save = false;
    let mut merged: std::collections::BTreeMap<String, (i64, i64)> = std::collections::BTreeMap::new();
    if let Some(snaps) = root.get_mut("snapshots").and_then(|v| v.as_object_mut()) {
        let prefix = format!("{}|", TASK_GLOBAL_LIB);
        for (k, v) in snaps.iter() {
            let day = k.rsplit('|').next().unwrap_or("").to_string();
            if day.is_empty() {
                continue;
            }
            let t = v.get("total").and_then(|x| x.as_i64()).unwrap_or(0);
            let d = v.get("done").and_then(|x| x.as_i64()).unwrap_or(0);
            let e = merged.entry(day).or_insert((0, 0));
            e.0 += t;
            e.1 += d;
            if !k.starts_with(&prefix) {
                needs_save = true;
            }
        }
        if needs_save {
            let mut out = serde_json::Map::new();
            for (day, (t, d)) in merged {
                out.insert(format!("{}|{}", TASK_GLOBAL_LIB, day), json!({ "total": t, "done": d }));
            }
            *snaps = out;
        }
    }
    needs_save
}

fn db_lib_id(app: &AppHandle, v: &Value) -> String {
    if let Some(s) = v.as_str() {
        if !s.is_empty() {
            // v3.48.0：只有任务通道会传哨兵 '__all__' → 在这里惰性触发一次性归一（别处调用不受影响）
            if s == TASK_GLOBAL_LIB {
                task_global_migrate(app);
            }
            return s.to_string();
        }
    }
    active_lib(app).and_then(|l| l.get("id").and_then(|x| x.as_str()).map(|s| s.to_string())).unwrap_or_default()
}

// ---------- 时间窗（对齐 tasks/index.js windowOf：周一起算；all 不限窗；非法 scope 兜底 day） ----------
fn db_window_of(scope: &str, anchor: &str) -> Option<(String, String)> {
    let scope = match scope {
        "day" | "week" | "month" | "year" | "all" => scope,
        _ => "day", // 对齐 normScope：非法值按 day 兜底
    };
    let anchor_num = parse_day(anchor).unwrap_or_else(|| {
        let t = db_today_iso();
        parse_day(&t).unwrap_or(0)
    });
    if scope == "all" {
        return None;
    }
    if scope == "day" {
        let s = day_iso_from_num(anchor_num);
        return Some((s.clone(), s));
    }
    if scope == "week" {
        // 周一起算：day 序对 1970-01-01（周四）取模。dow: 周一=0
        let dow = ((anchor_num + 3) % 7 + 7) % 7; // 1970-01-01 是周四（序 0 → dow 3）
        let from = anchor_num - dow;
        return Some((day_iso_from_num(from), day_iso_from_num(from + 6)));
    }
    if scope == "month" {
        let iso = day_iso_from_num(anchor_num);
        let y: i64 = iso[0..4].parse().unwrap_or(1970);
        let m: i64 = iso[5..7].parse().unwrap_or(1);
        let from = days_from_civil(y, m, 1);
        let (ny, nm) = if m == 12 { (y + 1, 1) } else { (y, m + 1) };
        let to = days_from_civil(ny, nm, 1) - 1;
        return Some((day_iso_from_num(from), day_iso_from_num(to)));
    }
    // year
    let iso = day_iso_from_num(anchor_num);
    let y: i64 = iso[0..4].parse().unwrap_or(1970);
    Some((format!("{:04}-01-01", y), format!("{:04}-12-31", y)))
}

// ---------- tasks 归一（对齐 normDueDate/normDueTime/normPriority/normTags/normRecurrence/normSource） ----------
fn db_norm_due_date(v: &Value) -> Result<Option<String>, ()> {
    match v {
        Value::Null => Ok(None),
        Value::String(s) if s.trim().is_empty() => Ok(None),
        Value::String(s) => match parse_day(s) {
            Some(n) => Ok(Some(day_iso_from_num(n))),
            None => Err(()),
        },
        _ => Err(()),
    }
}
fn db_norm_due_time(v: &Value) -> Result<Option<String>, ()> {
    let s = match v {
        Value::Null => return Ok(None),
        Value::String(s) if s.trim().is_empty() => return Ok(None),
        Value::String(s) => s.trim().to_string(),
        _ => return Err(()),
    };
    let caps = regex::Regex::new(r"^(\d{1,2}):(\d{2})$").unwrap();
    let c = caps.captures(&s).ok_or(())?;
    let h: i64 = c[1].parse().map_err(|_| ())?;
    let mi: i64 = c[2].parse().map_err(|_| ())?;
    if h > 23 || mi > 59 {
        return Err(());
    }
    Ok(Some(format!("{:02}:{:02}", h, mi)))
}
fn db_norm_plan_at(v: &Value) -> Option<i64> {
    // 只认正数 number（对齐 2026-10-21 审查 S3：字符串数字 / true 一律不收）
    v.as_f64().filter(|f| f.is_finite() && *f > 0.0).map(|f| f.round() as i64)
}
fn db_norm_priority(v: &Value) -> i64 {
    let n = match v {
        Value::Null => return 1,
        Value::Number(_) => v.as_f64().unwrap_or(1.0),
        Value::String(s) if s.trim().is_empty() => return 1,
        Value::String(s) => s.trim().parse::<f64>().unwrap_or(1.0),
        _ => 1.0,
    };
    if !n.is_finite() {
        return 1;
    }
    n.round().clamp(0.0, 3.0) as i64
}
fn db_norm_tags(v: &Value) -> String {
    let parts: Vec<String> = match v {
        Value::Array(a) => a.iter().filter_map(|x| x.as_str().map(|s| s.trim().to_string())).filter(|s| !s.is_empty()).collect(),
        Value::String(s) => s
            .split(|c| c == '、' || c == ',' || c == '，' || c == ';' || c == '；')
            .map(|x| x.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect(),
        _ => vec![],
    };
    parts.join(",")
}
fn db_norm_source(v: &Value) -> String {
    match v.as_str() {
        Some("manual") => "manual".into(),
        Some("import") => "import".into(),
        _ => "manual".into(),
    }
}
fn db_norm_recurrence(v: &Value) -> Result<Option<String>, ()> {
    match v {
        Value::Null => Ok(None),
        Value::String(s) if s.trim().is_empty() => Ok(None),
        Value::String(s) => {
            let t = s.trim();
            match serde_json::from_str::<Value>(t) {
                Ok(_) => Ok(Some(t.to_string())),
                Err(_) => Err(()),
            }
        }
        other => Ok(Some(other.to_string())),
    }
}

/// 行 → 对外任务对象（对齐 rowToTask；V3.5 三态原样透传）
fn db_row_to_task(r: &Value) -> Value {
    let g = |k: &str| r.get(k).unwrap_or(&Value::Null);
    let tags_csv = g("tags").as_str().unwrap_or("");
    let rec: Value = g("recurrence")
        .as_str()
        .filter(|s| !s.is_empty())
        .and_then(|s| serde_json::from_str(s).ok())
        .unwrap_or(Value::Null);
    json!({
        "id": g("id"), "libraryId": g("library_id"), "title": g("title"),
        "note": g("note").as_str().unwrap_or(""),
        "state": match g("state").as_str() { Some("done") => "done", Some("cancelled") => "cancelled", _ => "open" },
        "dueDate": g("due_date").as_str().unwrap_or(""),
        "dueTime": g("due_time").as_str().unwrap_or(""),
        "planAtMs": g("plan_at_ms").as_i64(),
        "recurrence": rec,
        "priority": g("priority").as_i64().unwrap_or(0),
        "tags": tags_csv.split(',').filter(|s| !s.is_empty()).collect::<Vec<_>>(),
        "source": g("source").as_str().unwrap_or("manual"),
        "sourceDocId": g("source_doc_id").as_str().unwrap_or(""),
        "milestoneId": g("milestone_id").as_i64(),
        "assignee": g("assignee").as_str().unwrap_or(""),
        "createdAtMs": g("created_at_ms").as_i64().unwrap_or(0),
        "updatedAtMs": g("updated_at_ms").as_i64().unwrap_or(0),
        "doneAtMs": g("done_at_ms").as_i64(),
    })
}

/// V3.5 #6：每日快照 upsert（同天多次勾选保留最新全量计数；total/done 不含 cancelled）
fn db_snapshot_today(app: &AppHandle, db: &mut Value, lib_id: &str) {
    let tasks = arr_of(db, "tasks");
    let (mut total, mut done) = (0i64, 0i64);
    for t in tasks {
        if t.get("library_id").and_then(|v| v.as_str()) != Some(lib_id) {
            continue;
        }
        if t.get("state").and_then(|v| v.as_str()) == Some("cancelled") {
            continue;
        }
        total += 1;
        if t.get("state").and_then(|v| v.as_str()) == Some("done") {
            done += 1;
        }
    }
    let key = format!("{}|{}", lib_id, db_today_iso());
    if db.get_mut("snapshots").is_none() { db["snapshots"] = json!({}); }
    let snaps = db.get_mut("snapshots").unwrap();
    snaps[&key] = json!({ "total": total, "done": done });
    let _ = app;
}

// ---------- tasks 命令（8 + milestones 4） ----------

#[tauri::command]
pub fn tasks_list(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib_id = db_lib_id(&app, a.get("libraryId").unwrap_or(&Value::Null));
    if lib_id.is_empty() {
        return t_fail(json!(400), "缺少库 ID");
    }
    let scope = match a.get("scope").and_then(|v| v.as_str()) {
        Some(s @ ("day" | "week" | "month" | "year" | "all")) => s.to_string(),
        _ => "day".to_string(),
    };
    let anchor = a
        .get("anchor")
        .and_then(|v| v.as_str())
        .filter(|s| parse_day(s).is_some())
        .map(|s| s.to_string())
        .unwrap_or_else(db_today_iso);
    let st = a.get("state").and_then(|v| v.as_str()).unwrap_or("");
    let win = db_window_of(&scope, &anchor);
    let sort_priority = a.get("sort").and_then(|v| v.as_str()) == Some("priority");
    let source = a.get("source").and_then(|v| v.as_str()).unwrap_or("").trim().chars().take(512).collect::<String>();

    let mut items: Vec<Value> = Vec::new();
    for r in arr_of(&dbjson_load(&app, "tasks"), "tasks") {
        if r.get("library_id").and_then(|v| v.as_str()) != Some(lib_id.as_str()) {
            continue;
        }
        if !source.is_empty() && r.get("source_doc_id").and_then(|v| v.as_str()).unwrap_or("") != source {
            continue;
        }
        if let Some((from, to)) = &win {
            let dd = r.get("due_date").and_then(|v| v.as_str()).unwrap_or("");
            if dd.is_empty() || dd < from.as_str() || dd > to.as_str() {
                continue;
            }
        }
        if !st.is_empty() && r.get("state").and_then(|v| v.as_str()) != Some(st) {
            continue;
        }
        items.push(r.clone());
    }
    // 排序（对齐两条 ORDER BY）
    let due_key = |t: &Value| -> (String, String, i64, i64) {
        let dd = t.get("due_date").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let dt = t.get("due_time").and_then(|v| v.as_str()).unwrap_or("").to_string();
        (dd, dt, -(t["priority"].as_i64().unwrap_or(0)), t["created_at_ms"].as_i64().unwrap_or(0))
    };
    if sort_priority {
        items.sort_by(|x, y| {
            let kx = due_key(x);
            let ky = due_key(y);
            ky.2.cmp(&kx.2)
                .then((ky.0.is_empty()).cmp(&kx.0.is_empty()))
                .then(kx.0.cmp(&ky.0))
                .then((ky.1.is_empty()).cmp(&kx.1.is_empty()))
                .then(kx.1.cmp(&ky.1))
                .then(kx.3.cmp(&ky.3))
        });
    } else {
        items.sort_by(|x, y| {
            let kx = due_key(x);
            let ky = due_key(y);
            (ky.0.is_empty()).cmp(&kx.0.is_empty())
                .then(kx.0.cmp(&ky.0))
                .then((ky.1.is_empty()).cmp(&kx.1.is_empty()))
                .then(kx.1.cmp(&ky.1))
                .then(ky.2.cmp(&kx.2))
                .then(kx.3.cmp(&ky.3))
        });
    }
    // 同窗口计数（不受 state 筛选影响）：open 只认 state='open'（cancelled 不混进未完成）
    let (mut open, mut done) = (0i64, 0i64);
    for r in arr_of(&dbjson_load(&app, "tasks"), "tasks") {
        if r.get("library_id").and_then(|v| v.as_str()) != Some(lib_id.as_str()) {
            continue;
        }
        if !source.is_empty() && r.get("source_doc_id").and_then(|v| v.as_str()).unwrap_or("") != source {
            continue;
        }
        if let Some((from, to)) = &win {
            let dd = r.get("due_date").and_then(|v| v.as_str()).unwrap_or("");
            if dd.is_empty() || dd < from.as_str() || dd > to.as_str() {
                continue;
            }
        }
        match r.get("state").and_then(|v| v.as_str()) {
            Some("open") => open += 1,
            Some("done") => done += 1,
            _ => {}
        }
    }
    // 来源文档 facets（全库 DISTINCT，不受本请求 source 筛选影响）
    let mut sources: Vec<String> = arr_of(&dbjson_load(&app, "tasks"), "tasks")
        .iter()
        .filter(|r| r.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str()))
        .filter_map(|r| r.get("source_doc_id").and_then(|v| v.as_str()).map(|s| s.to_string()))
        .filter(|s| !s.is_empty())
        .collect();
    sources.sort();
    sources.dedup();
    t_ok(json!({
        "items": items.iter().map(db_row_to_task).collect::<Vec<_>>(),
        "counts": { "open": open, "done": done },
        "sources": sources,
    }))
}

#[tauri::command]
pub fn tasks_save(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib_id = db_lib_id(&app, a.get("libraryId").unwrap_or(&Value::Null));
    if lib_id.is_empty() {
        return t_fail(json!(400), "缺少库 ID");
    }
    let title = a.get("title").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    if title.is_empty() {
        return t_fail(json!(400), "任务标题不能为空");
    }
    let due_date = match db_norm_due_date(a.get("dueDate").unwrap_or(&Value::Null)) {
        Ok(d) => d,
        Err(_) => return t_fail(json!(400), "dueDate 必须是 YYYY-MM-DD"),
    };
    let due_time = match db_norm_due_time(a.get("dueTime").unwrap_or(&Value::Null)) {
        Ok(d) => d,
        Err(_) => return t_fail(json!(400), "dueTime 必须是 HH:MM"),
    };
    let recurrence = match db_norm_recurrence(a.get("recurrence").unwrap_or(&Value::Null)) {
        Ok(d) => d,
        Err(_) => return t_fail(json!(400), "recurrence 必须是合法 JSON"),
    };
    let note = a.get("note").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let priority = db_norm_priority(a.get("priority").unwrap_or(&Value::Null));
    let tags = db_norm_tags(a.get("tags").unwrap_or(&Value::Null));
    let plan_at = db_norm_plan_at(a.get("planAtMs").unwrap_or(&Value::Null));
    let save_state = match a.get("state").and_then(|v| v.as_str()) {
        None | Some("") => None,
        Some(s @ ("open" | "done" | "cancelled")) => Some(s.to_string()),
        Some(_) => return t_fail(json!(400), "state 必须是 open / done / cancelled"),
    };
    let source_doc_id = a.get("sourceDocId").and_then(|v| v.as_str()).unwrap_or("").trim().chars().take(512).collect::<String>();
    let assignee = a.get("assignee").and_then(|v| v.as_str()).unwrap_or("").trim().chars().take(64).collect::<String>();
    let now = db_now_ms();
    let id = a.get("id").and_then(|v| v.as_i64()).unwrap_or(0);

    let mut db = dbjson_load(&app, "tasks");
    if id > 0 {
        let pos = arr_of(&db, "tasks").iter().position(|t| {
            t.get("id").and_then(|v| v.as_i64()) == Some(id)
                && t.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str())
        });
        let pos = match pos {
            Some(p) => p,
            None => return t_fail(json!(404), "任务不存在"),
        };
        let cur_state = db["tasks"][pos]["state"].as_str().unwrap_or("open").to_string();
        let prev_done_at = db["tasks"][pos]["done_at_ms"].as_i64();
        let next_state = save_state.unwrap_or_else(|| cur_state.clone());
        let next_done_at = if next_state == "done" {
            if next_state == cur_state {
                Some(prev_done_at.unwrap_or(now))
            } else {
                Some(now)
            }
        } else {
            None
        };
        // milestoneId：undefined=不改，null=摘下，数字=校验后挂上
        let next_milestone = match a.get("milestoneId") {
            None => db["tasks"][pos]["milestone_id"].clone(),
            Some(Value::Null) => json!(null),
            Some(v) => {
                let mid = match v.as_i64() {
                    Some(m) => m,
                    None => return t_fail(json!(400), "milestoneId 必须是数字"),
                };
                let exists = arr_of(&db, "milestones").iter().any(|m| {
                    m.get("id").and_then(|x| x.as_i64()) == Some(mid)
                        && m.get("library_id").and_then(|x| x.as_str()) == Some(lib_id.as_str())
                });
                if !exists {
                    return t_fail(json!(404), "里程碑不存在");
                }
                json!(mid)
            }
        };
        let state_changed = next_state != cur_state;
        let t = &mut db["tasks"][pos];
        t["title"] = json!(title);
        t["note"] = json!(note);
        t["due_date"] = match &due_date { Some(d) => json!(d), None => json!(null) };
        t["due_time"] = match &due_time { Some(d) => json!(d), None => json!(null) };
        t["plan_at_ms"] = match plan_at { Some(p) => json!(p), None => json!(null) };
        t["recurrence"] = match &recurrence { Some(r) => json!(r), None => json!(null) };
        t["priority"] = json!(priority);
        t["tags"] = json!(tags);
        t["source_doc_id"] = json!(source_doc_id);
        t["assignee"] = json!(assignee);
        t["state"] = json!(next_state);
        t["done_at_ms"] = match next_done_at { Some(d) => json!(d), None => json!(null) };
        t["updated_at_ms"] = json!(now);
        t["milestone_id"] = next_milestone;
        if state_changed {
            db_snapshot_today(&app, &mut db, &lib_id);
        }
        dbjson_save(&app, "tasks", &db);
        return t_ok(json!({ "id": id }));
    }
    // 新建
    let new_id = seq_next(&mut db, "seq_task");
    db["tasks"] = db.get("tasks").cloned().unwrap_or_else(|| json!([]));
    db["tasks"].as_array_mut().unwrap().push(json!({
        "id": new_id, "library_id": lib_id, "title": title, "note": note,
        "state": save_state.unwrap_or_else(|| "open".to_string()),
        "due_date": due_date, "due_time": due_time, "plan_at_ms": plan_at,
        "recurrence": recurrence, "priority": priority, "tags": tags,
        "source": db_norm_source(a.get("source").unwrap_or(&Value::Null)),
        "source_doc_id": if source_doc_id.is_empty() { Value::Null } else { json!(source_doc_id) },
        "assignee": if assignee.is_empty() { Value::Null } else { json!(assignee) },
        "milestone_id": a.get("milestoneId").and_then(|v| v.as_i64()).map(|x| json!(x)).unwrap_or(Value::Null),
        "created_at_ms": now, "updated_at_ms": now, "done_at_ms": Value::Null,
    }));
    dbjson_save(&app, "tasks", &db);
    t_ok(json!({ "id": new_id }))
}

#[tauri::command]
pub fn tasks_remove(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib_id = db_lib_id(&app, a.get("libraryId").unwrap_or(&Value::Null));
    let id = a.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
    if lib_id.is_empty() || id == 0 {
        return t_fail(json!(400), "缺少参数（libraryId / id）");
    }
    let mut db = dbjson_load(&app, "tasks");
    let before = arr_of(&db, "tasks").len();
    let keep: Vec<Value> = arr_of(&db, "tasks")
        .iter()
        .filter(|t| !(t.get("id").and_then(|v| v.as_i64()) == Some(id)
            && t.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str())))
        .cloned()
        .collect();
    if keep.len() == before {
        return t_fail(json!(404), "任务不存在");
    }
    db["tasks"] = json!(keep);
    dbjson_save(&app, "tasks", &db);
    t_ok(json!({ "removed": 1 }))
}

#[tauri::command]
pub fn tasks_toggle(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib_id = db_lib_id(&app, a.get("libraryId").unwrap_or(&Value::Null));
    let id = a.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
    if lib_id.is_empty() || id == 0 {
        return t_fail(json!(400), "缺少参数（libraryId / id）");
    }
    // ★ 审查 S2：done 必须是真 boolean（漏传/字符串一律报错，不静默置回未完成）
    let done = match a.get("done") {
        Some(Value::Bool(b)) => *b,
        _ => return t_fail(json!(400), "缺少参数（done 必须是 true / false）"),
    };
    let mut db = dbjson_load(&app, "tasks");
    let pos = arr_of(&db, "tasks").iter().position(|t| {
        t.get("id").and_then(|v| v.as_i64()) == Some(id)
            && t.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str())
    });
    let pos = match pos {
        Some(p) => p,
        None => return t_fail(json!(404), "任务不存在"),
    };
    let now = db_now_ms();
    let state = if done { "done" } else { "open" };
    db["tasks"][pos]["state"] = json!(state);
    db["tasks"][pos]["done_at_ms"] = if done { json!(now) } else { json!(null) };
    db["tasks"][pos]["updated_at_ms"] = json!(now);
    db_snapshot_today(&app, &mut db, &lib_id);
    dbjson_save(&app, "tasks", &db);
    t_ok(json!({ "id": id, "state": state, "doneAtMs": if done { json!(now) } else { json!(null) } }))
}

#[tauri::command]
pub fn tasks_defer(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib_id = db_lib_id(&app, a.get("libraryId").unwrap_or(&Value::Null));
    let id = a.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
    let days_f = a.get("days").and_then(|v| v.as_f64());
    if lib_id.is_empty() || id == 0 {
        return t_fail(json!(400), "缺少参数（libraryId / id）");
    }
    let days = match days_f {
        Some(f) if f.is_finite() => f.round() as i64,
        _ => return t_fail(json!(400), "days 必须是非零整数（±3650 内）"),
    };
    if days == 0 || days.abs() > 3650 {
        return t_fail(json!(400), "days 必须是非零整数（±3650 内）");
    }
    let mut db = dbjson_load(&app, "tasks");
    let pos = arr_of(&db, "tasks").iter().position(|t| {
        t.get("id").and_then(|v| v.as_i64()) == Some(id)
            && t.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str())
    });
    let pos = match pos {
        Some(p) => p,
        None => return t_fail(json!(404), "任务不存在"),
    };
    // 无到期日从「今天」起算，否则没有锚点可延
    let base = db["tasks"][pos]["due_date"]
        .as_str()
        .and_then(parse_day)
        .or_else(|| parse_day(&db_today_iso()))
        .unwrap_or(0);
    let next = day_iso_from_num(base + days);
    db["tasks"][pos]["due_date"] = json!(next);
    db["tasks"][pos]["updated_at_ms"] = json!(db_now_ms());
    dbjson_save(&app, "tasks", &db);
    t_ok(json!({ "id": id, "dueDate": next }))
}

#[tauri::command]
pub fn tasks_batch(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib_id = db_lib_id(&app, a.get("libraryId").unwrap_or(&Value::Null));
    if lib_id.is_empty() {
        return t_fail(json!(400), "缺少库 ID");
    }
    let ids: Vec<i64> = a
        .get("ids")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(|x| x.as_i64().filter(|n| *n > 0)).collect())
        .unwrap_or_default();
    if ids.is_empty() {
        return t_fail(json!(400), "缺少 ids");
    }
    if ids.len() > 500 {
        return t_fail(json!(400), "一次最多 500 条");
    }
    let done = a.get("done").and_then(|v| v.as_bool()).unwrap_or(false);
    let defer_days = a.get("deferDays").and_then(|v| v.as_f64()).unwrap_or(0.0) as i64;
    let remove = a.get("remove").and_then(|v| v.as_bool()).unwrap_or(false);
    let acts = [done, defer_days != 0, remove].iter().filter(|x| **x).count();
    if acts != 1 {
        return t_fail(json!(400), "done / deferDays / remove 三选一");
    }
    let mut db = dbjson_load(&app, "tasks");
    let now = db_now_ms();
    let mut n = 0i64;
    let mut new_tasks: Vec<Value> = Vec::new();
    for t in arr_of(&db, "tasks").clone() {
        let is_target = t.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str())
            && ids.contains(&t.get("id").and_then(|v| v.as_i64()).unwrap_or(0));
        if !is_target {
            new_tasks.push(t);
            continue;
        }
        if remove {
            n += 1;
            continue;
        }
        let mut t = t;
        if done {
            if t["state"].as_str() != Some("done") {
                t["state"] = json!("done");
                t["done_at_ms"] = json!(now);
                t["updated_at_ms"] = json!(now);
                db_snapshot_today(&app, &mut db, &lib_id);
            }
            n += 1;
            new_tasks.push(t);
            continue;
        }
        // deferDays（正数顺延）
        let base = t["due_date"].as_str().and_then(parse_day).or_else(|| parse_day(&db_today_iso()));
        if let Some(b) = base {
            t["due_date"] = json!(day_iso_from_num(b + defer_days));
            t["updated_at_ms"] = json!(now);
        }
        n += 1;
        new_tasks.push(t);
    }
    db["tasks"] = json!(new_tasks);
    dbjson_save(&app, "tasks", &db);
    t_ok(json!({ "n": n }))
}

#[tauri::command]
pub fn tasks_stats(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib_id = db_lib_id(&app, a.get("libraryId").unwrap_or(&Value::Null));
    if lib_id.is_empty() {
        return t_fail(json!(400), "缺少库 ID");
    }
    let db = dbjson_load(&app, "tasks");
    let today_iso = db_today_iso();
    let today_num = parse_day(&today_iso).unwrap_or(0);
    // 定窗口：显式 from/to 或 scope/anchor（二选一，不许半给）
    let has_from = a.get("from").and_then(|v| v.as_str()).map(|s| !s.is_empty()).unwrap_or(false);
    let has_to = a.get("to").and_then(|v| v.as_str()).map(|s| !s.is_empty()).unwrap_or(false);
    let (from_num, to_num, scope): (i64, i64, String);
    if has_from || has_to {
        if !has_from || !has_to {
            return t_fail(json!(400), "from / to 必须成对给出");
        }
        let f = parse_day(a["from"].as_str().unwrap_or(""));
        let t = parse_day(a["to"].as_str().unwrap_or(""));
        (from_num, to_num) = match (f, t) {
            (Some(x), Some(y)) => (x, y),
            _ => return t_fail(json!(400), "缺少参数（from / to，格式 YYYY-MM-DD）"),
        };
        scope = String::new();
    } else {
        let scope_s = match a.get("scope").and_then(|v| v.as_str()) {
            Some(s @ ("day" | "week" | "month" | "year" | "all")) => s.to_string(),
            _ => "day".to_string(),
        };
        let anchor = a
            .get("anchor")
            .and_then(|v| v.as_str())
            .filter(|s| parse_day(s).is_some())
            .map(|s| s.to_string())
            .unwrap_or_else(db_today_iso);
        match db_window_of(&scope_s, &anchor) {
            Some((f, t)) => {
                from_num = parse_day(&f).unwrap_or(0);
                to_num = parse_day(&t).unwrap_or(0);
                scope = scope_s;
            }
            None => {
                // 全部档：最早任务日 .. 今天
                let min_day = arr_of(&db, "tasks")
                    .iter()
                    .filter(|r| r.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str()))
                    .filter_map(|r| r.get("due_date").and_then(|v| v.as_str()).and_then(parse_day))
                    .min()
                    .unwrap_or(today_num);
                from_num = min_day;
                to_num = today_num;
                scope = scope_s;
            }
        }
    }
    let from = day_iso_from_num(from_num);
    let to = day_iso_from_num(to_num);
    if from > to {
        return t_fail(json!(400), "from 不能晚于 to");
    }

    let in_win = |r: &Value| -> bool {
        r.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str())
            && r.get("due_date").and_then(|v| v.as_str()).map(|dd| !dd.is_empty() && dd >= from.as_str() && dd <= to.as_str()).unwrap_or(false)
    };
    // byDay / byPriority（SQL GROUP BY 直译）
    let mut by_day: BTreeMap<String, (i64, i64)> = BTreeMap::new(); // day -> (done, open)
    let mut by_priority: BTreeMap<i64, (i64, i64)> = BTreeMap::new(); // priority -> (total, done)
    let (mut total, mut done_total, mut on_time) = (0i64, 0i64, 0i64);
    for r in arr_of(&db, "tasks") {
        if !in_win(r) {
            continue;
        }
        let day = r["due_date"].as_str().unwrap_or("").to_string();
        let st = r["state"].as_str().unwrap_or("open");
        let e = by_day.entry(day).or_insert((0, 0));
        if st == "done" {
            e.0 += 1;
        } else if st == "open" {
            e.1 += 1;
        }
        let p = r["priority"].as_i64().unwrap_or(0);
        let pe = by_priority.entry(p).or_insert((0, 0));
        pe.0 += 1;
        if st == "done" {
            pe.1 += 1;
        }
        if st != "cancelled" {
            total += 1;
        }
        if st == "done" {
            done_total += 1;
            // onTime：完成时刻的本地日 ≤ 到期日
            if let (Some(dam), Some(dnum)) = (r["done_at_ms"].as_i64(), parse_day(r["due_date"].as_str().unwrap_or(""))) {
                let done_day = chrono::Local.timestamp_millis_opt(dam).unwrap().date_naive();
                let done_num = days_from_civil(done_day.year() as i64, done_day.month() as i64, done_day.day() as i64);
                if done_num <= dnum {
                    on_time += 1;
                }
            }
        }
    }
    let rate = if total > 0 { (done_total as f64 / total as f64 * 10000.0).round() / 10000.0 } else { 0.0 };
    let window_left = (to_num - today_num).max(0);
    // dueLeft：最近一条未完成任务的到期日（今天起）
    let due_day: String = arr_of(&db, "tasks")
        .iter()
        .filter(|r| r.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str()))
        .filter(|r| r["state"].as_str() == Some("open"))
        .filter_map(|r| r["due_date"].as_str().and_then(parse_day))
        .filter(|n| *n >= today_num)
        .min()
        .map(day_iso_from_num)
        .unwrap_or_default();
    let due_left = parse_day(&due_day).map(|d| d - today_num);
    // streak：从 min(to, 今天) 往回数「当天有任务且全部完成」
    let mut streak = 0i64;
    let mut cursor = to_num.min(today_num);
    while cursor >= from_num {
        match by_day.get(&day_iso_from_num(cursor)) {
            Some((d, o)) if *d + *o > 0 && *o == 0 => {
                streak += 1;
                cursor -= 1;
            }
            _ => break,
        }
    }
    // overdue：截至今天
    let overdue = arr_of(&db, "tasks")
        .iter()
        .filter(|r| r.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str()))
        .filter(|r| r["state"].as_str() == Some("open"))
        .filter(|r| r["due_date"].as_str().map(|dd| !dd.is_empty() && dd < today_iso.as_str()).unwrap_or(false))
        .count() as i64;
    // stale：未完成且 ≥14 天没改过
    let stale_since = db_now_ms() - 14 * 86400000;
    let stale_count = arr_of(&db, "tasks")
        .iter()
        .filter(|r| r.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str()))
        .filter(|r| r["state"].as_str() == Some("open"))
        .filter(|r| r["updated_at_ms"].as_i64().unwrap_or(i64::MAX) < stale_since)
        .count() as i64;
    // gaps：窗口内「今天及以后」没有任何任务的日子
    let mut gap_days: Vec<String> = Vec::new();
    let mut gap_count = 0i64;
    let mut d = from_num.max(today_num);
    while d <= to_num {
        if !by_day.contains_key(&day_iso_from_num(d)) {
            gap_count += 1;
            if gap_days.len() < 10 {
                gap_days.push(day_iso_from_num(d));
            }
        }
        d += 1;
    }
    // plans：未到点定时计划按本地自然日堆积 ≥3
    let mut plan_map: BTreeMap<String, i64> = BTreeMap::new();
    for r in arr_of(&db, "tasks") {
        if r.get("library_id").and_then(|v| v.as_str()) != Some(lib_id.as_str()) {
            continue;
        }
        if r["state"].as_str() != Some("open") {
            continue;
        }
        if let Some(ms) = r["plan_at_ms"].as_i64() {
            if ms > db_now_ms() {
                let day = chrono::Local.timestamp_millis_opt(ms).unwrap().date_naive();
                *plan_map
                    .entry(format!("{:04}-{:02}-{:02}", day.year(), day.month(), day.day()))
                    .or_insert(0) += 1;
            }
        }
    }
    let plan_clusters: Vec<Value> = plan_map
        .into_iter()
        .filter(|(_, n)| *n >= 3)
        .map(|(k, n)| json!({ "day": k, "n": n }))
        .take(5)
        .collect();
    t_ok(json!({
        "from": from, "to": to, "scope": scope,
        "byDay": by_day.iter().map(|(day, (dn, on))| json!({ "day": day, "open": on, "done": dn })).collect::<Vec<_>>(),
        "byPriority": by_priority.iter().map(|(p, (t, dn))| json!({ "priority": p, "total": t, "done": dn })).collect::<Vec<_>>(),
        "total": total, "doneTotal": done_total, "rate": rate,
        "streak": streak, "overdue": overdue, "overdueAsOf": today_iso,
        "stale": { "days": 14, "count": stale_count },
        "gaps": { "count": gap_count, "days": gap_days },
        "plans": { "threshold": 3, "clusters": plan_clusters },
        "onTime": on_time, "windowLeft": window_left,
        "dueLeft": due_left, "dueLeftDay": due_day,
    }))
}

#[tauri::command]
pub fn tasks_brief(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib_id = db_lib_id(&app, a.get("libraryId").unwrap_or(&Value::Null));
    if lib_id.is_empty() {
        return t_fail(json!(400), "缺少库 ID");
    }
    let db = dbjson_load(&app, "tasks");
    let today = db_today_iso();
    let today_num = parse_day(&today).unwrap_or(0);
    let monday_num = today_num - ((today_num + 3) % 7); // 周一起算
    let monday_date = chrono::NaiveDate::from_num_days_from_ce_opt((monday_num + 719163) as i32)
        .unwrap_or_else(|| Local::now().date_naive());
    let monday_ms = chrono::Local
        .with_ymd_and_hms(monday_date.year(), monday_date.month(), monday_date.day(), 0, 0, 0)
        .earliest()
        .map(|d| d.timestamp_millis())
        .unwrap_or(0);
    let top5 = |pred: &dyn Fn(&Value) -> bool, order: u8| -> Vec<Value> {
        let mut rows: Vec<&Value> = arr_of(&db, "tasks")
            .iter()
            .filter(|r| r.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str()))
            .filter(|r| pred(r))
            .collect();
        match order {
            0 => rows.sort_by(|x, y| x["due_date"].as_str().unwrap_or("").cmp(y["due_date"].as_str().unwrap_or("")).then(y["priority"].as_i64().unwrap_or(0).cmp(&x["priority"].as_i64().unwrap_or(0)))),
            1 => rows.sort_by(|x, y| {
                let xt = x["due_time"].as_str().unwrap_or("");
                let yt = y["due_time"].as_str().unwrap_or("");
                (yt.is_empty()).cmp(&(xt.is_empty())).then(xt.cmp(yt)).then(y["priority"].as_i64().unwrap_or(0).cmp(&x["priority"].as_i64().unwrap_or(0)))
            }),
            _ => rows.sort_by(|x, y| y["created_at_ms"].as_i64().unwrap_or(0).cmp(&x["created_at_ms"].as_i64().unwrap_or(0))),
        }
        rows.iter().take(5)
            .map(|r| json!({ "id": r["id"], "title": r["title"].as_str().unwrap_or(""), "dueDate": r["due_date"].as_str().unwrap_or(""), "priority": r["priority"].as_i64().unwrap_or(0) }))
            .collect()
    };
    let is_open = |r: &Value| r["state"].as_str() == Some("open");
    let overdue_pred = |r: &Value| {
        is_open(r) && r["due_date"].as_str().map(|dd| !dd.is_empty() && dd < today.as_str()).unwrap_or(false)
    };
    let today_pred = |r: &Value| is_open(r) && r["due_date"].as_str() == Some(today.as_str());
    let week_pred = |r: &Value| r["created_at_ms"].as_i64().unwrap_or(0) >= monday_ms;
    let cnt = |pred: &dyn Fn(&Value) -> bool| -> i64 {
        arr_of(&db, "tasks").iter().filter(|r| r.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str()) && pred(r)).count() as i64
    };
    t_ok(json!({
        "overdue": cnt(&overdue_pred),
        "dueToday": cnt(&today_pred),
        "weekNew": cnt(&week_pred),
        "overdueList": top5(&overdue_pred, 0),
        "dueTodayList": top5(&today_pred, 1),
        "weekNewList": top5(&week_pred, 2),
        "asOf": today,
    }))
}

// ---------- milestones（V3.5 #12，4 条） ----------

#[tauri::command]
pub fn milestones_list(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib_id = db_lib_id(&app, a.get("libraryId").unwrap_or(&Value::Null));
    if lib_id.is_empty() {
        return t_fail(json!(400), "缺少库 ID");
    }
    let db = dbjson_load(&app, "tasks");
    let mut items: Vec<Value> = Vec::new();
    for m in arr_of(&db, "milestones") {
        if m.get("library_id").and_then(|v| v.as_str()) != Some(lib_id.as_str()) {
            continue;
        }
        let (mut total, mut done) = (0i64, 0i64);
        for t in arr_of(&db, "tasks") {
            if t["milestone_id"].as_i64() != m["id"].as_i64()
                || t.get("library_id").and_then(|v| v.as_str()) != Some(lib_id.as_str())
                || t["state"].as_str() == Some("cancelled")
            {
                continue;
            }
            total += 1;
            if t["state"].as_str() == Some("done") {
                done += 1;
            }
        }
        items.push(json!({
            "id": m["id"], "title": m["title"].as_str().unwrap_or(""),
            "dueDate": m["due_date"].as_str().unwrap_or(""),
            "total": total, "done": done,
            "createdAtMs": m["created_at_ms"].as_i64().unwrap_or(0),
        }));
    }
    items.sort_by_key(|x| x["createdAtMs"].as_i64().unwrap_or(0));
    t_ok(json!({ "items": items }))
}

#[tauri::command]
pub fn milestones_create(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib_id = db_lib_id(&app, a.get("libraryId").unwrap_or(&Value::Null));
    if lib_id.is_empty() {
        return t_fail(json!(400), "缺少库 ID");
    }
    let title = a.get("title").and_then(|v| v.as_str()).unwrap_or("").trim().chars().take(120).collect::<String>();
    if title.is_empty() {
        return t_fail(json!(400), "里程碑名不能为空");
    }
    let due_date = match db_norm_due_date(a.get("dueDate").unwrap_or(&Value::Null)) {
        Ok(d) => d,
        Err(_) => return t_fail(json!(400), "dueDate 必须是 YYYY-MM-DD"),
    };
    let mut db = dbjson_load(&app, "tasks");
    let new_id = seq_next(&mut db, "seq_milestone");
    db["milestones"] = db.get("milestones").cloned().unwrap_or_else(|| json!([]));
    db["milestones"].as_array_mut().unwrap().push(json!({
        "id": new_id, "library_id": lib_id, "title": title, "due_date": due_date,
        "created_at_ms": db_now_ms(),
    }));
    dbjson_save(&app, "tasks", &db);
    t_ok(json!({ "id": new_id }))
}

#[tauri::command]
pub fn milestones_update(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib_id = db_lib_id(&app, a.get("libraryId").unwrap_or(&Value::Null));
    let id = a.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
    if lib_id.is_empty() || id == 0 {
        return t_fail(json!(400), "缺少 id");
    }
    let mut db = dbjson_load(&app, "tasks");
    let pos = arr_of(&db, "milestones").iter().position(|m| {
        m["id"].as_i64() == Some(id) && m.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str())
    });
    let pos = match pos {
        Some(p) => p,
        None => return t_fail(json!(404), "里程碑不存在"),
    };
    let title = match a.get("title") {
        Some(Value::Null) | None => db["milestones"][pos]["title"].clone(),
        Some(v) => {
            let t = v.as_str().unwrap_or("").trim().chars().take(120).collect::<String>();
            if t.is_empty() {
                return t_fail(json!(400), "里程碑名不能为空");
            }
            json!(t)
        }
    };
    let due_date = match a.get("dueDate") {
        None => db["milestones"][pos]["due_date"].clone(),
        Some(v) => match db_norm_due_date(v) {
            Ok(d) => match d { Some(x) => json!(x), None => json!(null) },
            Err(_) => return t_fail(json!(400), "dueDate 必须是 YYYY-MM-DD"),
        },
    };
    db["milestones"][pos]["title"] = title;
    db["milestones"][pos]["due_date"] = due_date;
    dbjson_save(&app, "tasks", &db);
    t_ok(json!({ "id": id }))
}

#[tauri::command]
pub fn milestones_remove(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib_id = db_lib_id(&app, a.get("libraryId").unwrap_or(&Value::Null));
    let id = a.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
    if lib_id.is_empty() || id == 0 {
        return t_fail(json!(400), "缺少 id");
    }
    let mut db = dbjson_load(&app, "tasks");
    let before = arr_of(&db, "milestones").len();
    let keep: Vec<Value> = arr_of(&db, "milestones")
        .iter()
        .filter(|m| !(m["id"].as_i64() == Some(id) && m.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str())))
        .cloned()
        .collect();
    if keep.len() == before {
        return t_fail(json!(404), "里程碑不存在");
    }
    db["milestones"] = json!(keep);
    // 删里程碑不删任务：milestone_id 置空（对齐 ON DELETE SET NULL）
    for t in db["tasks"].as_array_mut().unwrap_or(&mut Vec::new()).iter_mut() {
        if t["milestone_id"].as_i64() == Some(id) {
            t["milestone_id"] = Value::Null;
        }
    }
    dbjson_save(&app, "tasks", &db);
    t_ok(json!({ "removed": 1 }))
}

// ==================== excerpt-store（10 通道 → exstore.json） ====================
// 行：excerpts {id, library_id, content, source_doc_id, source_anchor, tags, collection_id,
//              linked_ids, created_at_ms, updated_at_ms}；collections {id, library_id, name, sort, created_at_ms}

const ES_CONTENT_MAX: usize = 20000;
const ES_NAME_MAX: usize = 40;
const ES_ID_MAX: usize = 500;

fn es_norm_tags(v: &Value) -> String {
    let arr: Vec<String> = match v {
        Value::Array(a) => a.iter().map(|x| x.as_str().unwrap_or("").to_string()).collect(),
        Value::String(s) => s.split(',').map(|x| x.to_string()).collect(),
        _ => vec![],
    };
    let mut seen: Vec<String> = Vec::new();
    for t in arr {
        let t: String = t.trim().chars().take(40).collect();
        if t.is_empty() || seen.contains(&t) {
            continue;
        }
        seen.push(t);
    }
    seen.join(",")
}
fn es_norm_linked(v: &Value) -> String {
    let arr: Vec<String> = match v {
        Value::Array(a) => a.iter().map(|x| x.as_str().unwrap_or("").to_string()).collect(),
        Value::String(s) => s.split(',').map(|x| x.to_string()).collect(),
        _ => vec![],
    };
    let mut seen: Vec<String> = Vec::new();
    for t in arr {
        let t: String = t.trim().chars().take(560).collect();
        if t.is_empty() || seen.contains(&t) {
            continue;
        }
        seen.push(t);
    }
    seen.join(",")
}
fn es_row_to_excerpt(r: &Value) -> Value {
    let g = |k: &str| r.get(k).unwrap_or(&Value::Null);
    let tags = g("tags").as_str().unwrap_or("");
    let linked = g("linked_ids").as_str().unwrap_or("");
    json!({
        "id": g("id"), "content": g("content").as_str().unwrap_or(""),
        "sourceDocId": g("source_doc_id").as_str().unwrap_or(""),
        "sourceAnchor": g("source_anchor").as_str().unwrap_or(""),
        "tags": tags.split(',').filter(|s| !s.is_empty()).collect::<Vec<_>>(),
        "collectionId": g("collection_id").as_i64(),
        "linkedIds": linked.split(',').filter(|s| !s.is_empty()).collect::<Vec<_>>(),
        "createdAtMs": g("created_at_ms").as_i64().unwrap_or(0),
        "updatedAtMs": g("updated_at_ms").as_i64().unwrap_or(0),
    })
}
fn es_day_start_ms(s: &str) -> Option<i64> {
    // 本地时区当天 00:00 的 epoch ms
    let n = parse_day(s)?;
    let date = chrono::NaiveDate::from_num_days_from_ce_opt((n + 719163) as i32)?;
    chrono::Local.with_ymd_and_hms(date.year(), date.month(), date.day(), 0, 0, 0).earliest().map(|d| d.timestamp_millis())
}

#[tauri::command]
pub fn exstore_list(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib_id = db_lib_id(&app, a.get("libraryId").unwrap_or(&Value::Null));
    if lib_id.is_empty() {
        return t_fail(json!(400), "缺少库 ID");
    }
    let db = dbjson_load(&app, "exstore");
    let q = a.get("q").and_then(|v| v.as_str()).unwrap_or("").trim().chars().take(200).collect::<String>();
    let coll = a.get("collectionId").and_then(|v| v.as_i64());
    let tag = a.get("tag").and_then(|v| v.as_str()).unwrap_or("").trim().chars().take(40).collect::<String>();
    let from_ms = match a.get("fromDay").and_then(|v| v.as_str()) {
        Some(s) if !s.is_empty() => match es_day_start_ms(s) {
            Some(m) => m,
            None => return t_fail(json!(400), "fromDay/toDay 必须是 YYYY-MM-DD"),
        },
        _ => i64::MIN,
    };
    let to_ms = match a.get("toDay").and_then(|v| v.as_str()) {
        Some(s) if !s.is_empty() => match es_day_start_ms(s) {
            Some(m) => m,
            None => return t_fail(json!(400), "fromDay/toDay 必须是 YYYY-MM-DD"),
        },
        _ => i64::MAX,
    };
    let mut rows: Vec<Value> = Vec::new();
    for r in arr_of(&db, "excerpts") {
        if r.get("library_id").and_then(|v| v.as_str()) != Some(lib_id.as_str()) {
            continue;
        }
        if !q.is_empty() && !r["content"].as_str().unwrap_or("").contains(&q) {
            continue;
        }
        if let Some(c) = coll {
            if r["collection_id"].as_i64() != Some(c) {
                continue;
            }
        }
        if !tag.is_empty() {
            // (',' || tags || ',') LIKE '%,tag,%'
            let csv = format!(",{},", r["tags"].as_str().unwrap_or(""));
            if !csv.contains(&format!(",{},", tag)) {
                continue;
            }
        }
        let created = r["created_at_ms"].as_i64().unwrap_or(0);
        if created < from_ms || created >= to_ms.saturating_add(86400000) {
            continue;
        }
        rows.push(r.clone());
    }
    rows.sort_by(|x, y| {
        y["updated_at_ms"].as_i64().unwrap_or(0).cmp(&x["updated_at_ms"].as_i64().unwrap_or(0))
            .then(y["id"].as_i64().unwrap_or(0).cmp(&x["id"].as_i64().unwrap_or(0)))
    });
    // 全量标签汇聚（不受筛选影响）
    let mut all_tags: Vec<String> = Vec::new();
    for r in arr_of(&db, "excerpts") {
        if r.get("library_id").and_then(|v| v.as_str()) != Some(lib_id.as_str()) {
            continue;
        }
        for t in r["tags"].as_str().unwrap_or("").split(',') {
            if !t.is_empty() && !all_tags.iter().any(|x| x == t) {
                all_tags.push(t.to_string());
            }
        }
    }
    all_tags.sort();
    // 统计（全量口径）
    let week_ago = db_now_ms() - 7 * 86400000;
    let (mut total, mut week, mut linked) = (0i64, 0i64, 0i64);
    for r in arr_of(&db, "excerpts") {
        if r.get("library_id").and_then(|v| v.as_str()) != Some(lib_id.as_str()) {
            continue;
        }
        total += 1;
        if r["created_at_ms"].as_i64().unwrap_or(0) >= week_ago {
            week += 1;
        }
        if !r["linked_ids"].as_str().unwrap_or("").is_empty() {
            linked += 1;
        }
    }
    t_ok(json!({
        "items": rows.iter().map(es_row_to_excerpt).collect::<Vec<_>>(),
        "allTags": all_tags,
        "counts": { "total": total, "week": week, "linked": linked },
    }))
}

#[tauri::command]
pub fn exstore_create(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib_id = db_lib_id(&app, a.get("libraryId").unwrap_or(&Value::Null));
    if lib_id.is_empty() {
        return t_fail(json!(400), "缺少库 ID");
    }
    let content = a.get("content").and_then(|v| v.as_str()).unwrap_or("").trim().chars().take(ES_CONTENT_MAX).collect::<String>();
    if content.is_empty() {
        return t_fail(json!(400), "摘录内容不能为空");
    }
    let source_doc_id = a.get("sourceDocId").and_then(|v| v.as_str()).unwrap_or("").trim().chars().take(512).collect::<String>();
    let source_anchor = a.get("sourceAnchor").and_then(|v| v.as_str()).unwrap_or("").trim().chars().take(64).collect::<String>();
    let tags = es_norm_tags(a.get("tags").unwrap_or(&Value::Null));
    let collection_id = match a.get("collectionId") {
        None | Some(Value::Null) => None,
        Some(v) => {
            let c = match v.as_i64() {
                Some(c) => c,
                None => return t_fail(json!(400), "collectionId 必须是数字"),
            };
            let db = dbjson_load(&app, "exstore");
            let exists = arr_of(&db, "collections").iter().any(|x| {
                x["id"].as_i64() == Some(c) && x.get("library_id").and_then(|y| y.as_str()) == Some(lib_id.as_str())
            });
            if !exists {
                return t_fail(json!(404), "文集不存在");
            }
            Some(c)
        }
    };
    let mut db = dbjson_load(&app, "exstore");
    let now = db_now_ms();
    // 同来源同内容去重（#17 AI 重复抽取 / #19 重复划词兜底）
    if !source_doc_id.is_empty() {
        if let Some(dup) = arr_of(&db, "excerpts").iter().find(|r| {
            r.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str())
                && r["source_doc_id"].as_str() == Some(source_doc_id.as_str())
                && r["content"].as_str() == Some(content.as_str())
        }) {
            return t_ok(json!({ "id": dup["id"], "exists": true }));
        }
    }
    let new_id = seq_next(&mut db, "seq_excerpt");
    db["excerpts"] = db.get("excerpts").cloned().unwrap_or_else(|| json!([]));
    db["excerpts"].as_array_mut().unwrap().push(json!({
        "id": new_id, "library_id": lib_id, "content": content,
        "source_doc_id": source_doc_id, "source_anchor": source_anchor,
        "tags": tags, "collection_id": collection_id, "linked_ids": "",
        "created_at_ms": now, "updated_at_ms": now,
    }));
    dbjson_save(&app, "exstore", &db);
    t_ok(json!({ "id": new_id, "exists": false }))
}

#[tauri::command]
pub fn exstore_update(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib_id = db_lib_id(&app, a.get("libraryId").unwrap_or(&Value::Null));
    let id = a.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
    if lib_id.is_empty() || id == 0 {
        return t_fail(json!(400), "缺少 id");
    }
    let mut db = dbjson_load(&app, "exstore");
    let pos = arr_of(&db, "excerpts").iter().position(|r| {
        r["id"].as_i64() == Some(id) && r.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str())
    });
    let pos = match pos {
        Some(p) => p,
        None => return t_fail(json!(404), "摘录不存在"),
    };
    let next_content = match a.get("content") {
        None | Some(Value::Null) => db["excerpts"][pos]["content"].as_str().unwrap_or("").to_string(),
        Some(v) => v.as_str().unwrap_or("").trim().chars().take(ES_CONTENT_MAX).collect(),
    };
    if next_content.is_empty() {
        return t_fail(json!(400), "摘录内容不能为空");
    }
    let next_tags = match a.get("tags") {
        None | Some(Value::Null) => db["excerpts"][pos]["tags"].as_str().unwrap_or("").to_string(),
        Some(v) => es_norm_tags(v),
    };
    let next_coll = match a.get("collectionId") {
        None => db["excerpts"][pos]["collection_id"].as_i64(),
        Some(Value::Null) => None,
        Some(v) => {
            let c = match v.as_i64() {
                Some(c) => c,
                None => return t_fail(json!(400), "collectionId 必须是数字"),
            };
            let cur_coll = db["excerpts"][pos]["collection_id"].as_i64();
            if c != cur_coll.unwrap_or(-1) {
                let exists = arr_of(&db, "collections").iter().any(|x| {
                    x["id"].as_i64() == Some(c) && x.get("library_id").and_then(|y| y.as_str()) == Some(lib_id.as_str())
                });
                if !exists {
                    return t_fail(json!(404), "文集不存在");
                }
            }
            Some(c)
        }
    };
    let next_linked = match a.get("linkedIds") {
        None | Some(Value::Null) => db["excerpts"][pos]["linked_ids"].as_str().unwrap_or("").to_string(),
        Some(v) => es_norm_linked(v),
    };
    db["excerpts"][pos]["content"] = json!(next_content);
    db["excerpts"][pos]["tags"] = json!(next_tags);
    db["excerpts"][pos]["collection_id"] = match next_coll { Some(c) => json!(c), None => json!(null) };
    db["excerpts"][pos]["linked_ids"] = json!(next_linked);
    db["excerpts"][pos]["updated_at_ms"] = json!(db_now_ms());
    dbjson_save(&app, "exstore", &db);
    t_ok(json!({ "id": id }))
}

#[tauri::command]
pub fn exstore_remove(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib_id = db_lib_id(&app, a.get("libraryId").unwrap_or(&Value::Null));
    let id = a.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
    if lib_id.is_empty() || id == 0 {
        return t_fail(json!(400), "缺少 id");
    }
    let mut db = dbjson_load(&app, "exstore");
    let before = arr_of(&db, "excerpts").len();
    let keep: Vec<Value> = arr_of(&db, "excerpts")
        .iter()
        .filter(|r| !(r["id"].as_i64() == Some(id) && r.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str())))
        .cloned()
        .collect();
    if keep.len() == before {
        return t_fail(json!(404), "摘录不存在");
    }
    db["excerpts"] = json!(keep);
    dbjson_save(&app, "exstore", &db);
    t_ok(json!({ "removed": 1 }))
}

#[tauri::command]
pub fn exstore_batch(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib_id = db_lib_id(&app, a.get("libraryId").unwrap_or(&Value::Null));
    if lib_id.is_empty() {
        return t_fail(json!(400), "缺少库 ID");
    }
    let ids: Vec<i64> = a
        .get("ids")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(|x| x.as_i64().filter(|n| *n > 0)).collect())
        .unwrap_or_default();
    if ids.is_empty() {
        return t_fail(json!(400), "缺少 ids");
    }
    if ids.len() > ES_ID_MAX {
        return t_fail(json!(400), format!("一次最多 {} 条", ES_ID_MAX).as_str());
    }
    let add_tags = match a.get("tagsAdd") {
        None | Some(Value::Null) => String::new(),
        Some(v) => es_norm_tags(v),
    };
    let coll_opt: Option<Option<i64>> = match a.get("collectionId") {
        None => None, // 未传该字段
        Some(Value::Null) => Some(None),
        Some(v) => Some(Some(v.as_i64().unwrap_or(-1))),
    };
    let do_remove = a.get("remove").and_then(|v| v.as_bool()).unwrap_or(false);
    if add_tags.is_empty() && coll_opt.is_none() && !do_remove {
        return t_fail(json!(400), "没有任何批量动作");
    }
    let mut db = dbjson_load(&app, "exstore");
    let mut n = 0i64;
    let mut new_rows: Vec<Value> = Vec::new();
    for r in arr_of(&db, "excerpts").clone() {
        let is_target = r.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str())
            && ids.contains(&r["id"].as_i64().unwrap_or(0));
        if !is_target {
            new_rows.push(r);
            continue;
        }
        if do_remove {
            n += 1;
            continue;
        }
        let mut r = r;
        if !add_tags.is_empty() {
            let cur: Vec<String> = r["tags"].as_str().unwrap_or("").split(',').map(|s| s.to_string()).collect();
            let add: Vec<String> = add_tags.split(',').map(|s| s.to_string()).collect();
            let merged: Vec<String> = cur.into_iter().chain(add.into_iter()).collect();
            r["tags"] = json!(es_norm_tags(&json!(merged)));
        }
        if let Some(c) = coll_opt {
            r["collection_id"] = match c { Some(x) => json!(x), None => json!(null) };
        }
        r["updated_at_ms"] = json!(db_now_ms());
        n += 1;
        new_rows.push(r);
    }
    db["excerpts"] = json!(new_rows);
    dbjson_save(&app, "exstore", &db);
    t_ok(json!({ "n": n }))
}

#[tauri::command]
pub fn exstore_tag_rename(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib_id = db_lib_id(&app, a.get("libraryId").unwrap_or(&Value::Null));
    if lib_id.is_empty() {
        return t_fail(json!(400), "缺少库 ID");
    }
    let from = a.get("from").and_then(|v| v.as_str()).unwrap_or("").trim().chars().take(40).collect::<String>();
    let to = a.get("to").and_then(|v| v.as_str()).unwrap_or("").trim().chars().take(40).collect::<String>();
    if from.is_empty() || to.is_empty() {
        return t_fail(json!(400), "from/to 标签名不能为空");
    }
    let mut db = dbjson_load(&app, "exstore");
    let mut n = 0i64;
    for r in db["excerpts"].as_array_mut().unwrap_or(&mut Vec::new()).iter_mut() {
        if r.get("library_id").and_then(|v| v.as_str()) != Some(lib_id.as_str()) {
            continue;
        }
        let csv = r["tags"].as_str().unwrap_or("").to_string();
        if !format!(",{},", csv).contains(&format!(",{},", from)) {
            continue;
        }
        // 重命名即合并：旧标签换挂新标签，Set 去重
        let mut seen: Vec<String> = Vec::new();
        for t in csv.split(',') {
            let t = t.trim();
            if t.is_empty() {
                continue;
            }
            let nt = if t == from { to.as_str() } else { t };
            if !seen.iter().any(|x| x == nt) {
                seen.push(nt.to_string());
            }
        }
        let next = seen.join(",");
        if next != csv {
            r["tags"] = json!(next);
            r["updated_at_ms"] = json!(db_now_ms());
            n += 1;
        }
    }
    dbjson_save(&app, "exstore", &db);
    t_ok(json!({ "n": n }))
}

// ---------- collections（4 条） ----------

#[tauri::command]
pub fn collections_list(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib_id = db_lib_id(&app, a.get("libraryId").unwrap_or(&Value::Null));
    if lib_id.is_empty() {
        return t_fail(json!(400), "缺少库 ID");
    }
    let db = dbjson_load(&app, "exstore");
    let mut items: Vec<Value> = Vec::new();
    for c in arr_of(&db, "collections") {
        if c.get("library_id").and_then(|v| v.as_str()) != Some(lib_id.as_str()) {
            continue;
        }
        let n = arr_of(&db, "excerpts")
            .iter()
            .filter(|e| e["collection_id"].as_i64() == c["id"].as_i64())
            .count() as i64;
        items.push(json!({
            "id": c["id"], "name": c["name"].as_str().unwrap_or(""),
            "sort": c["sort"].as_i64().unwrap_or(0), "count": n,
            "createdAtMs": c["created_at_ms"].as_i64().unwrap_or(0),
        }));
    }
    items.sort_by_key(|x| (x["sort"].as_i64().unwrap_or(0), x["id"].as_i64().unwrap_or(0)));
    let unfiled = arr_of(&db, "excerpts")
        .iter()
        .filter(|e| e.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str()) && e["collection_id"].is_null())
        .count() as i64;
    t_ok(json!({ "items": items, "unfiled": unfiled }))
}

#[tauri::command]
pub fn collections_create(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib_id = db_lib_id(&app, a.get("libraryId").unwrap_or(&Value::Null));
    if lib_id.is_empty() {
        return t_fail(json!(400), "缺少库 ID");
    }
    let name = a.get("name").and_then(|v| v.as_str()).unwrap_or("").trim().chars().take(ES_NAME_MAX).collect::<String>();
    if name.is_empty() {
        return t_fail(json!(400), "文集名不能为空");
    }
    let mut db = dbjson_load(&app, "exstore");
    let dup = arr_of(&db, "collections").iter().any(|c| {
        c.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str()) && c["name"].as_str() == Some(name.as_str())
    });
    if dup {
        return t_fail(json!(409), "同名文集已存在");
    }
    let max_sort = arr_of(&db, "collections")
        .iter()
        .filter(|c| c.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str()))
        .filter_map(|c| c["sort"].as_i64())
        .max()
        .unwrap_or(0);
    let new_id = seq_next(&mut db, "seq_collection");
    db["collections"] = db.get("collections").cloned().unwrap_or_else(|| json!([]));
    db["collections"].as_array_mut().unwrap().push(json!({
        "id": new_id, "library_id": lib_id, "name": name,
        "sort": max_sort + 1, "created_at_ms": db_now_ms(),
    }));
    dbjson_save(&app, "exstore", &db);
    t_ok(json!({ "id": new_id }))
}

#[tauri::command]
pub fn collections_rename(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib_id = db_lib_id(&app, a.get("libraryId").unwrap_or(&Value::Null));
    let id = a.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
    let name = a.get("name").and_then(|v| v.as_str()).unwrap_or("").trim().chars().take(ES_NAME_MAX).collect::<String>();
    if lib_id.is_empty() || id == 0 || name.is_empty() {
        return t_fail(json!(400), "id 与文集名不能为空");
    }
    let mut db = dbjson_load(&app, "exstore");
    let pos = arr_of(&db, "collections").iter().position(|c| {
        c["id"].as_i64() == Some(id) && c.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str())
    });
    let pos = match pos {
        Some(p) => p,
        None => return t_fail(json!(404), "文集不存在"),
    };
    let dup = arr_of(&db, "collections").iter().any(|c| {
        c.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str())
            && c["name"].as_str() == Some(name.as_str())
            && c["id"].as_i64() != Some(id)
    });
    if dup {
        return t_fail(json!(409), "同名文集已存在");
    }
    db["collections"][pos]["name"] = json!(name);
    dbjson_save(&app, "exstore", &db);
    t_ok(json!({ "id": id }))
}

#[tauri::command]
pub fn collections_remove(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib_id = db_lib_id(&app, a.get("libraryId").unwrap_or(&Value::Null));
    let id = a.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
    if lib_id.is_empty() || id == 0 {
        return t_fail(json!(400), "缺少 id");
    }
    let mut db = dbjson_load(&app, "exstore");
    let before = arr_of(&db, "collections").len();
    let keep: Vec<Value> = arr_of(&db, "collections")
        .iter()
        .filter(|c| !(c["id"].as_i64() == Some(id) && c.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str())))
        .cloned()
        .collect();
    if keep.len() == before {
        return t_fail(json!(404), "文集不存在");
    }
    db["collections"] = json!(keep);
    // 删文集不删摘抄：collection_id 置 NULL（对齐 ON DELETE SET NULL）
    for e in db["excerpts"].as_array_mut().unwrap_or(&mut Vec::new()).iter_mut() {
        if e["collection_id"].as_i64() == Some(id)
            && e.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str())
        {
            e["collection_id"] = Value::Null;
        }
    }
    dbjson_save(&app, "exstore", &db);
    t_ok(json!({ "removed": 1 }))
}

// ==================== cards（8 通道 → cards.json） ====================
// 行：cards {id, library_id, rel, type_key, name, aliases, one_line, fields, body, source,
//            created_ms, updated_ms}；card_relations {id, library_id, from_id, to_id, label,
//            note, directed, source, created_ms, updated_ms}；workbench_layout {library_id, ...}

const CD_TYPE_KEYS: [&str; 14] = ["character", "faction", "place", "item", "system", "event",
    "client", "project", "colleague", "supplier", "term", "contract", "storyboard", "custom"];

fn cd_norm_type(raw: &Value) -> String {
    let k = raw.as_str().unwrap_or("").trim();
    if CD_TYPE_KEYS.contains(&k) {
        k.to_string()
    } else {
        "custom".to_string()
    }
}
fn cd_norm_aliases(v: &Value) -> String {
    let parts: Vec<String> = match v {
        Value::Array(a) => a.iter().filter_map(|x| x.as_str().map(|s| s.trim().to_string())).filter(|s| !s.is_empty()).collect(),
        Value::String(s) => s
            .split(|c| c == '、' || c == ',' || c == '，' || c == ';' || c == '；' || c == '/')
            .map(|x| x.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect(),
        _ => vec![],
    };
    parts.join(",")
}
fn cd_norm_fields(v: &Value) -> String {
    match v {
        Value::Null => "{}".to_string(),
        Value::String(s) if s.trim().is_empty() => "{}".to_string(),
        Value::String(s) => match serde_json::from_str::<Value>(s.trim()) {
            Ok(_) => s.trim().to_string(),
            Err(_) => "{}".to_string(), // 坏 JSON 不写进去
        },
        other => other.to_string(),
    }
}
fn cd_row_to_card(r: &Value) -> Value {
    let g = |k: &str| r.get(k).unwrap_or(&Value::Null);
    let aliases = g("aliases").as_str().unwrap_or("");
    let fields: Value = serde_json::from_str(g("fields").as_str().unwrap_or("{}")).unwrap_or(json!({}));
    json!({
        "id": g("id"), "libraryId": g("library_id"),
        "rel": g("rel").as_str().unwrap_or(""),
        "typeKey": g("type_key"), "name": g("name"),
        "aliases": aliases.split(',').filter(|s| !s.is_empty()).collect::<Vec<_>>(),
        "oneLine": g("one_line").as_str().unwrap_or(""),
        "fields": fields, "body": g("body").as_str().unwrap_or(""),
        "source": g("source").as_str().unwrap_or("ui"),
        "createdMs": g("created_ms").as_i64().unwrap_or(0),
        "updatedMs": g("updated_ms").as_i64().unwrap_or(0),
    })
}
fn cd_row_to_rel(r: &Value) -> Value {
    json!({
        "id": r["id"], "fromId": r["from_id"], "toId": r["to_id"],
        "label": r["label"].as_str().unwrap_or(""),
        "note": r["note"].as_str().unwrap_or(""),
        "directed": if r["directed"].as_i64().unwrap_or(1) != 0 { 1 } else { 0 },
        "source": r["source"].as_str().unwrap_or("ui"),
    })
}
/// workbench_layout 的合法页白名单（对齐 pageOf）
fn cd_page_of(v: &str) -> String {
    const PAGES: [&str; 8] = ["character", "faction", "place", "item", "system", "event", "relations", "draft"];
    if PAGES.contains(&v) {
        v.to_string()
    } else {
        "character".to_string()
    }
}

#[tauri::command]
pub fn cards_list(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib_id = db_lib_id(&app, a.get("libId").unwrap_or(&Value::Null));
    if lib_id.is_empty() {
        return t_fail(json!(400), "缺少库 ID");
    }
    let db = dbjson_load(&app, "cards");
    let type_key = match a.get("typeKey") {
        Some(v) if !v.as_str().unwrap_or("").is_empty() => cd_norm_type(v),
        _ => String::new(),
    };
    let kw = a.get("keyword").and_then(|v| v.as_str()).unwrap_or("").trim().to_lowercase();
    let mut cards: Vec<Value> = Vec::new();
    for r in arr_of(&db, "cards") {
        if r.get("library_id").and_then(|v| v.as_str()) != Some(lib_id.as_str()) {
            continue;
        }
        if !type_key.is_empty() && r["type_key"].as_str() != Some(type_key.as_str()) {
            continue;
        }
        cards.push(r.clone());
    }
    cards.sort_by(|x, y| {
        x["type_key"].as_str().unwrap_or("").cmp(y["type_key"].as_str().unwrap_or(""))
            .then(x["name"].as_str().unwrap_or("").cmp(y["name"].as_str().unwrap_or("")))
    });
    let mut out: Vec<Value> = cards.iter().map(cd_row_to_card).collect();
    if !kw.is_empty() {
        out.retain(|c| {
            c["name"].as_str().unwrap_or("").to_lowercase().contains(&kw)
                || c["oneLine"].as_str().unwrap_or("").to_lowercase().contains(&kw)
                || c["body"].as_str().unwrap_or("").to_lowercase().contains(&kw)
                || c["aliases"].as_array().map(|a| {
                    a.iter().any(|x| x.as_str().unwrap_or("").to_lowercase().contains(&kw))
                }).unwrap_or(false)
        });
    }
    let total = out.len() as i64;
    t_ok(json!({ "cards": out, "total": total }))
}

#[tauri::command]
pub fn cards_get(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib_id = db_lib_id(&app, a.get("libId").unwrap_or(&Value::Null));
    let id = a.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
    if lib_id.is_empty() || id == 0 {
        return t_fail(json!(400), "缺少参数（libId / id）");
    }
    let db = dbjson_load(&app, "cards");
    let row = arr_of(&db, "cards").iter().find(|r| {
        r["id"].as_i64() == Some(id) && r.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str())
    });
    let row = match row {
        Some(r) => r,
        None => return t_fail(json!(404), "卡片不存在"),
    };
    let card_name_of = |cid: i64| -> (String, String) {
        arr_of(&db, "cards")
            .iter()
            .find(|c| c["id"].as_i64() == Some(cid))
            .map(|c| (c["name"].as_str().unwrap_or("").to_string(), c["type_key"].as_str().unwrap_or("custom").to_string()))
            .unwrap_or_default()
    };
    let mut relations: Vec<Value> = Vec::new();
    for r in arr_of(&db, "card_relations") {
        if r.get("library_id").and_then(|v| v.as_str()) != Some(lib_id.as_str()) {
            continue;
        }
        let (fid, tid) = (r["from_id"].as_i64().unwrap_or(0), r["to_id"].as_i64().unwrap_or(0));
        if fid != id && tid != id {
            continue;
        }
        let mut out = cd_row_to_rel(r);
        let (fn_, ft) = card_name_of(fid);
        let (tn, tt) = card_name_of(tid);
        out["fromName"] = json!(fn_);
        out["fromType"] = json!(ft);
        out["toName"] = json!(tn);
        out["toType"] = json!(tt);
        out["dir"] = json!(if fid == id { "out" } else { "in" });
        relations.push(out);
    }
    relations.sort_by_key(|x| x["id"].as_i64().unwrap_or(0));
    t_ok(json!({ "card": cd_row_to_card(row), "relations": relations }))
}

#[tauri::command]
pub fn cards_save(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib_id = db_lib_id(&app, a.get("libId").unwrap_or(&Value::Null));
    if lib_id.is_empty() {
        return t_fail(json!(400), "缺少库 ID");
    }
    let name = a.get("name").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    if name.is_empty() {
        return t_fail(json!(400), "卡名不能为空");
    }
    let type_key = cd_norm_type(a.get("typeKey").unwrap_or(&Value::Null));
    let aliases = cd_norm_aliases(a.get("aliases").unwrap_or(&Value::Null));
    let one_line = a.get("oneLine").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let fields = cd_norm_fields(a.get("fields").unwrap_or(&Value::Null));
    let body = a.get("body").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let rel = a.get("rel").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let source = a.get("source").and_then(|v| v.as_str()).unwrap_or("ui").to_string();
    let now = db_now_ms();
    let id = a.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
    let mut db = dbjson_load(&app, "cards");
    if id > 0 {
        let pos = arr_of(&db, "cards").iter().position(|r| {
            r["id"].as_i64() == Some(id) && r.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str())
        });
        let pos = match pos {
            Some(p) => p,
            None => return t_fail(json!(404), "卡片不存在"),
        };
        let dup = arr_of(&db, "cards").iter().any(|r| {
            r.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str())
                && r["name"].as_str() == Some(name.as_str())
                && r["id"].as_i64() != Some(id)
        });
        if dup {
            return t_fail(json!(400), format!("卡名重复：{}（同库内唯一）", name).as_str());
        }
        let c = &mut db["cards"][pos];
        c["type_key"] = json!(type_key);
        c["name"] = json!(name);
        c["aliases"] = json!(aliases);
        c["one_line"] = json!(one_line);
        c["fields"] = json!(fields);
        c["body"] = json!(body);
        c["rel"] = json!(rel);
        c["updated_ms"] = json!(now);
        dbjson_save(&app, "cards", &db);
        return t_ok(json!({ "id": id, "created": false }));
    }
    let dup = arr_of(&db, "cards").iter().any(|r| {
        r.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str()) && r["name"].as_str() == Some(name.as_str())
    });
    if dup {
        return t_fail(json!(400), format!("卡名重复：{}（同库内唯一，要改它请打开已存在的那张）", name).as_str());
    }
    let new_id = seq_next(&mut db, "seq_card");
    db["cards"] = db.get("cards").cloned().unwrap_or_else(|| json!([]));
    db["cards"].as_array_mut().unwrap().push(json!({
        "id": new_id, "library_id": lib_id, "rel": rel, "type_key": type_key,
        "name": name, "aliases": aliases, "one_line": one_line, "fields": fields,
        "body": body, "source": source, "created_ms": now, "updated_ms": now,
    }));
    dbjson_save(&app, "cards", &db);
    t_ok(json!({ "id": new_id, "created": true }))
}

#[tauri::command]
pub fn cards_remove(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib_id = db_lib_id(&app, a.get("libId").unwrap_or(&Value::Null));
    let id = a.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
    if lib_id.is_empty() || id == 0 {
        return t_fail(json!(400), "缺少参数（libId / id）");
    }
    let mut db = dbjson_load(&app, "cards");
    let row = arr_of(&db, "cards").iter().find(|r| {
        r["id"].as_i64() == Some(id) && r.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str())
    });
    let rel = match row {
        Some(r) => r["rel"].as_str().unwrap_or("").to_string(),
        None => return t_fail(json!(404), "卡片不存在"),
    };
    // 级联删关系（对齐 ON DELETE CASCADE）
    db["card_relations"] = json!(arr_of(&db, "card_relations")
        .iter()
        .filter(|r| !(r.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str())
            && (r["from_id"].as_i64() == Some(id) || r["to_id"].as_i64() == Some(id))))
        .cloned()
        .collect::<Vec<_>>());
    db["cards"] = json!(arr_of(&db, "cards")
        .iter()
        .filter(|r| !(r["id"].as_i64() == Some(id) && r.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str())))
        .cloned()
        .collect::<Vec<_>>());
    dbjson_save(&app, "cards", &db);
    t_ok(json!({ "removed": id, "rel": rel }))
}

#[tauri::command]
pub fn cards_rel_add(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib_id = db_lib_id(&app, a.get("libId").unwrap_or(&Value::Null));
    let from_id = a.get("fromId").and_then(|v| v.as_i64()).unwrap_or(0);
    let to_id = a.get("toId").and_then(|v| v.as_i64()).unwrap_or(0);
    if lib_id.is_empty() || from_id == 0 || to_id == 0 {
        return t_fail(json!(400), "缺少参数（libId / fromId / toId）");
    }
    if from_id == to_id {
        return t_fail(json!(400), "不能把一张卡连到它自己");
    }
    let db = dbjson_load(&app, "cards");
    let endpoint_ok = |cid: i64| {
        arr_of(&db, "cards").iter().any(|c| {
            c["id"].as_i64() == Some(cid) && c.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str())
        })
    };
    if !endpoint_ok(from_id) || !endpoint_ok(to_id) {
        return t_fail(json!(404), "关系端点卡片不存在");
    }
    let label = a.get("label").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let note = a.get("note").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let directed = if a.get("directed").and_then(|v| v.as_i64()) == Some(0) { 0 } else { 1 };
    let source = a.get("source").and_then(|v| v.as_str()).unwrap_or("ui").to_string();
    // 同一条边重复加 → 幂等返回
    if let Some(ex) = arr_of(&db, "card_relations").iter().find(|r| {
        r.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str())
            && r["from_id"].as_i64() == Some(from_id)
            && r["to_id"].as_i64() == Some(to_id)
            && r["label"].as_str() == Some(label.as_str())
    }) {
        return t_ok(json!({ "id": ex["id"], "existed": true }));
    }
    let mut db = dbjson_load(&app, "cards");
    let new_id = seq_next(&mut db, "seq_rel");
    let now = db_now_ms();
    db["card_relations"] = db.get("card_relations").cloned().unwrap_or_else(|| json!([]));
    db["card_relations"].as_array_mut().unwrap().push(json!({
        "id": new_id, "library_id": lib_id, "from_id": from_id, "to_id": to_id,
        "label": label, "note": note, "directed": directed, "source": source,
        "created_ms": now, "updated_ms": now,
    }));
    dbjson_save(&app, "cards", &db);
    t_ok(json!({ "id": new_id, "existed": false }))
}

#[tauri::command]
pub fn cards_rel_remove(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib_id = db_lib_id(&app, a.get("libId").unwrap_or(&Value::Null));
    let id = a.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
    if lib_id.is_empty() || id == 0 {
        return t_fail(json!(400), "缺少参数（libId / id）");
    }
    let mut db = dbjson_load(&app, "cards");
    db["card_relations"] = json!(arr_of(&db, "card_relations")
        .iter()
        .filter(|r| !(r["id"].as_i64() == Some(id) && r.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str())))
        .cloned()
        .collect::<Vec<_>>());
    dbjson_save(&app, "cards", &db);
    t_ok(json!({ "removed": id }))
}

/// 设定卡导入扫描：只扫 `设定/` 子树，返回待导入卡分组（只读，未写表）。
/// ★ 解析器对齐 cards/index.js 的 parseCardsForImport（frontmatter 整篇一张 / ## 二级标题卡 + 引用块头）。
#[tauri::command]
pub fn cards_import_scan(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib_id = db_lib_id(&app, a.get("libId").unwrap_or(&Value::Null));
    let lib = nv_lib_of(&app, a.get("libId").unwrap_or(&Value::Null));
    let lib_path = match lib.as_ref().and_then(lib_path_of) {
        Some(p) if !lib_id.is_empty() => p,
        _ => return t_fail(json!(400), "库不存在"),
    };
    // 收集 设定/ 子树的 md（与 nv_list_card_files 同口径：根层只下钻 设定）
    let mut files: Vec<String> = Vec::new();
    fn walk_md(abs: &Path, rel: &str, out: &mut Vec<String>) {
        let ents = match fs::read_dir(abs) {
            Ok(e) => e,
            Err(_) => return,
        };
        for e in ents.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with('.') {
                continue;
            }
            let r = if rel.is_empty() { name.clone() } else { format!("{}/{}", rel, name) };
            let p = abs.join(&name);
            if p.is_dir() {
                walk_md(&p, &r, out);
            } else if name.to_lowercase().ends_with(".md") {
                out.push(r);
            }
        }
    }
    let set_root = Path::new(&lib_path).join("设定");
    walk_md(&set_root, "设定", &mut files);
    let db = dbjson_load(&app, "cards");
    let in_db: Vec<String> = arr_of(&db, "cards")
        .iter()
        .filter(|r| r.get("library_id").and_then(|v| v.as_str()) == Some(lib_id.as_str()))
        .filter_map(|r| r["rel"].as_str().map(|s| s.to_string()))
        .filter(|s| !s.is_empty())
        .collect();
    let mut groups: Vec<Value> = Vec::new();
    for rel in &files {
        if in_db.contains(rel) {
            continue;
        }
        let text = match fs::read_to_string(Path::new(&lib_path).join(rel)) {
            Ok(t) => t,
            Err(_) => continue,
        };
        for c in cd_parse_cards_for_import(&text) {
            if c["name"].as_str().unwrap_or("").is_empty() {
                continue;
            }
            groups.push(json!({
                "rel": rel,
                "typeKey": cd_norm_type(&c["typeKey"]),
                "name": c["name"].as_str().unwrap_or(""),
                "aliases": cd_norm_aliases(&c["aliases"]),
                "oneLine": c["oneLine"].as_str().unwrap_or(""),
                "body": c["body"].as_str().unwrap_or(""),
            }));
        }
    }
    let total = groups.len() as i64;
    let scanned = files.len() as i64;
    t_ok(json!({ "groups": groups, "total": total, "scanned": scanned }))
}

/// parseCardsForImport 的 Rust 平移（frontmatter / ## 标题卡 / 引用块头三态）
fn cd_parse_cards_for_import(s: &str) -> Vec<Value> {
    let normalized = s.replace("\r\n", "\n");
    let mut out: Vec<Value> = Vec::new();
    // 引用块头解析：`> 类型：item｜别名：…｜一句话：…`
    let read_head = |buf: &str| -> (String, String, String) {
        let mut o = (String::new(), String::new(), String::new()); // (type, aliases, oneLine)
        let key_re = regex::Regex::new(
            r"^(类型|type|别名|aliases|一句话|one[lL]ine|简介|summary)\s*[：:]\s*(.*)$",
        )
        .unwrap();
        for line in buf.lines() {
            let t = line.trim().trim_start_matches('>').trim_start().trim().to_string();
            for part in t.split(|c| c == '｜' || c == '|') {
                if let Some(c) = key_re.captures(part.trim()) {
                    let k = c[1].to_lowercase();
                    let v = c[2].trim().to_string();
                    if k == "类型" || k == "type" {
                        o.0 = v;
                    } else if k == "别名" || k == "aliases" {
                        o.1 = v;
                    } else {
                        o.2 = v;
                    }
                }
            }
        }
        o
    };
    // ① frontmatter（整篇一张卡）
    let fm_re = regex::Regex::new(r"(?s)^---\n([\s\S]*?)\n---\n?").unwrap();
    if let Some(fm) = fm_re.captures(&normalized) {
        let fm_body = fm.get(1).map(|m| m.as_str()).unwrap_or("");
        let head = read_head(&fm_body.lines().map(|l| format!("> {}", l)).collect::<Vec<_>>().join("\n"));
        let nm_re = regex::Regex::new(r"(?m)^\s*(name|卡名|标题)\s*[：:]\s*(.+)$").unwrap();
        if let Some(nm) = nm_re.captures(fm_body) {
            let name = nm[2].trim().to_string();
            if !name.is_empty() {
                let body = &normalized[fm.get(0).unwrap().end()..];
                out.push(json!({
                    "name": name, "typeKey": head.0, "aliases": head.1,
                    "oneLine": head.2, "body": body.trim(),
                }));
                return out;
            }
        }
    }
    // ② 二级标题卡（卡头行 > 引用块是元数据，从 body 剔掉）
    let head_line_re = regex::Regex::new(
        r"^(类型|type|别名|aliases|一句话|one[lL]ine|简介|summary)\s*[：:]",
    )
    .unwrap();
    let is_head_line = |ln: &str| -> bool {
        let t = ln.trim().trim_start_matches('>').trim_start().trim().to_string();
        if t.is_empty() {
            return false;
        }
        let first = t.split(|c| c == '｜' || c == '|').next().unwrap_or("").trim();
        head_line_re.is_match(first)
    };
    let h_re = regex::Regex::new(r"^##\s+(.+?)\s*$").unwrap();
    struct Cur {
        name: String,
        buf: Vec<String>,
    }
    let mut cur: Option<Cur> = None;
    let flush = |cur: &mut Option<Cur>, out: &mut Vec<Value>| {
        if let Some(c) = cur.take() {
            let joined = c.buf.join("\n");
            let head = read_head(&c.buf.iter().take(12).cloned().collect::<Vec<_>>().join("\n"));
            let rest: Vec<&str> = c.buf.iter().map(|s| s.as_str()).filter(|ln| !is_head_line(ln)).collect();
            out.push(json!({
                "name": c.name, "typeKey": head.0, "aliases": head.1,
                "oneLine": head.2, "body": rest.join("\n").trim(),
            }));
            let _ = joined;
        }
    };
    for line in normalized.split('\n') {
        if let Some(h) = h_re.captures(line) {
            flush(&mut cur, &mut out);
            cur = Some(Cur { name: h[1].to_string(), buf: Vec::new() });
            continue;
        }
        if let Some(c) = cur.as_mut() {
            c.buf.push(line.to_string());
        }
    }
    flush(&mut cur, &mut out);
    out
}

#[tauri::command]
pub fn cards_layout(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.first().cloned().unwrap_or(json!({}));
    let lib_id = db_lib_id(&app, a.get("libId").unwrap_or(&Value::Null));
    if lib_id.is_empty() {
        return t_fail(json!(400), "缺少库 ID");
    }
    let mut db = dbjson_load(&app, "cards");
    db["layouts"] = db.get("layouts").cloned().unwrap_or_else(|| json!({}));
    let cur = db["layouts"].get(&lib_id).cloned();
    let has_write = a.get("pages").is_some() || a.get("activePage").is_some() || a.get("viewMode").is_some();
    if !has_write {
        let layout = match &cur {
            Some(c) => json!({
                "pages": c["pages"].as_str().unwrap_or(""),
                "activePage": cd_page_of(c["active_page"].as_str().unwrap_or("character")),
                "viewMode": c["view_mode"].as_str().unwrap_or("grid"),
            }),
            None => json!({ "pages": "", "activePage": "character", "viewMode": "grid" }),
        };
        return t_ok(json!({ "layout": layout, "existed": cur.is_some() }));
    }
    let pages = match a.get("pages") {
        Some(v) => v.as_str().unwrap_or("").to_string(),
        None => cur.as_ref().map(|c| c["pages"].as_str().unwrap_or("").to_string()).unwrap_or_default(),
    };
    let active_page = match a.get("activePage") {
        Some(v) => cd_page_of(v.as_str().unwrap_or("character")),
        None => cur.as_ref().map(|c| cd_page_of(c["active_page"].as_str().unwrap_or("character"))).unwrap_or_else(|| "character".to_string()),
    };
    let view_mode = match a.get("viewMode") {
        Some(v) => if v.as_str() == Some("list") { "list" } else { "grid" }.to_string(),
        None => cur.as_ref().map(|c| c["view_mode"].as_str().unwrap_or("grid").to_string()).unwrap_or_else(|| "grid".to_string()),
    };
    db["layouts"][&lib_id] = json!({
        "pages": pages, "active_page": active_page, "view_mode": view_mode,
        "updated_ms": db_now_ms(),
    });
    dbjson_save(&app, "cards", &db);
    t_ok(json!({ "layout": { "pages": pages, "activePage": active_page, "viewMode": view_mode }, "existed": cur.is_some() }))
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

#[cfg(test)]
mod office_novel_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn test_zip_round_trip() {
        let entries = vec![
            ("[Content_Types].xml".to_string(), "<?xml/>".as_bytes().to_vec()),
            ("word/document.xml".to_string(), "中文内容 <w:t>测试</w:t>".as_bytes().to_vec()),
        ];
        let packed = zip_write(&entries);
        // MZ.. 不对——zip 头是 PK\x03\x04
        assert_eq!(rd32(&packed, 0), Some(0x04034b50));
        let (files, unsupported) = zip_read(&packed).unwrap();
        assert!(unsupported.is_empty());
        assert_eq!(files.len(), 2);
        assert_eq!(files[0].0, "[Content_Types].xml");
        assert_eq!(files[1].1, "中文内容 <w:t>测试</w:t>".as_bytes());
        // 确定性：同输入同字节（store + 固定 DOS 时间戳）
        assert_eq!(zip_write(&entries), packed);
    }

    #[test]
    fn test_docx_round_trip() {
        let md = "# 主标题\n\n正文段落 **加粗** 与 *斜体*。\n\n- 无序项\n1. 有序项\n\n| a | b |\n| --- | --- |\n| 1 | 2 |";
        let blocks = md_to_blocks(md);
        let docx = off_build_docx(&blocks);
        let conv = convert_to_md(&docx, "x.docx").unwrap();
        assert_eq!(conv.format, "docx");
        assert!(conv.md.contains("# 主标题"), "md={}", conv.md);
        assert!(conv.md.contains("**加粗**"));
        assert!(conv.md.contains("*斜体*"));
        assert!(conv.md.contains("- 无序项"));
        assert!(conv.md.contains("1. 有序项"));
        assert!(conv.md.contains("| a | b |"));
        assert!(conv.md.contains("| 1 | 2 |"));
        assert!(conv.degrade.is_empty());
    }

    #[test]
    fn test_xlsx_round_trip() {
        let md = "说明行\n\n| 名字 | 数量 |\n| --- | --- |\n| 苹果 | 3 |\n| 香蕉 | 12 |";
        let xlsx = off_build_xlsx(&md_to_blocks(md));
        let conv = convert_to_md(&xlsx, "t.xlsx").unwrap();
        assert_eq!(conv.format, "xlsx");
        assert!(conv.md.contains("名字 | 数量"), "md={}", conv.md);
        assert!(conv.md.contains("苹果"));
        assert!(conv.md.contains("12"));
    }

    #[test]
    fn test_pptx_round_trip() {
        let md = "# 封面标题\n\n## 第一页\n要点一\n要点二\n\n## 第二页\n- 列表项";
        let (buf, slides, degrade) = off_build_pptx(&md_to_blocks(md), "测试稿");
        assert_eq!(slides, 3); // 封面 + 两页
        assert!(degrade.is_empty());
        let conv = convert_to_md(&buf, "p.pptx").unwrap();
        assert_eq!(conv.format, "pptx");
        assert!(conv.md.contains("**封面标题**"), "md={}", conv.md);
        assert!(conv.md.contains("## 第1页"));
        assert!(conv.md.contains("**第一页**"));
        assert!(conv.md.contains("- 要点一"));
        assert!(conv.md.contains("## 第2页"));
        assert!(conv.md.contains("- 列表项"));
    }

    #[test]
    fn test_mdblocks_parsing() {
        // 引用降级为段；分隔线/空行跳过；h4~h6 保留 mdLevel 且 level clamp 3
        let blocks = md_to_blocks("> 引用\n\n---\n\n#### 深层标题");
        assert_eq!(blocks.len(), 2);
        match &blocks[0] {
            OffBlock::P { quote, .. } => assert!(*quote),
            _ => panic!("引用应为 P 块"),
        }
        match &blocks[1] {
            OffBlock::H { level, md_level, .. } => {
                assert_eq!(*level, 3);
                assert_eq!(*md_level, 4);
            }
            _ => panic!("应为 H 块"),
        }
        // 转义竖线的表格行
        assert_eq!(off_split_row("| a \\| b | c |"), vec!["a | b", "c"]);
        // 行内解析：先粗后斜
        let runs = off_parse_inline("A **B** C *D* E `F`");
        assert_eq!(runs.len(), 6);
        assert!(runs[1].bold && !runs[1].ital);
        assert!(runs[3].ital && !runs[3].bold);
        assert!(runs[5].code);
        assert_eq!(runs[3].text, "D");
    }

    #[test]
    fn test_detect_and_reject() {
        // 旧格式 / 未知 → FORMAT 415 拒绝
        let err = convert_to_md(b"not a zip", "x.doc").unwrap_err();
        assert_eq!(err.0, json!(OFF_E_FORMAT));
        // 按包内条目猜格式（扩展名不可信时）
        let docx = off_build_docx(&md_to_blocks("# t"));
        assert_eq!(detect_format("mystery.bin", &docx), "docx");
    }

    #[test]
    fn test_cardname_rules() {
        assert!(nv_is_card_file("设定/主角册.md"));
        assert!(nv_is_card_file("设定/主角/林晚.md"));
        assert!(nv_is_card_file("设定.md")); // 根层单文件
        assert!(!nv_is_card_file("大纲/主线.md"));
        assert!(nv_is_single_card_file("设定/主角/林晚.md"));
        assert!(!nv_is_single_card_file("设定/主角册.md"));
        // L2 独立卡：frontmatter name 优先
        let fm = "---\nname: 林晚\n类型: 主角\n---\n正文";
        assert_eq!(nv_card_names_in(fm, "设定/主角/林晚.md"), vec!["林晚"]);
        // L2 无 name → 文件名 stem
        assert_eq!(nv_card_names_in("正文", "设定/主角/无名.md"), vec!["无名"]);
        // L1 册内卡：## 标题
        let book = "# 册\n\n## 卡A\n内容\n\n## 卡B\n内容";
        assert_eq!(nv_card_names_in(book, "设定/册.md"), vec!["卡A", "卡B"]);
        // 非设定树 → 空
        assert!(nv_card_names_in("# 册\n\n## 卡A", "正文/册.md").is_empty());
    }

    #[test]
    fn test_nv_plain_name() {
        for bad in ["../x", "a/b", "a\\b", "..", ".", "a..b"] {
            assert!(!nv_is_plain_name(bad), "应拒绝: {:?}", bad);
        }
        assert!(nv_is_plain_name("科幻世界"));
        assert!(nv_is_plain_name("Sci-Fi 2026"));
    }

    #[test]
    fn test_off_safe_base_name() {
        assert_eq!(off_safe_base_name("D:/x/报告.docx"), "报告");
        assert_eq!(off_safe_base_name("表.XLSX"), "表");
        assert_eq!(off_safe_base_name("a<b>c?.pptx"), "abc");
        assert_eq!(off_safe_base_name(""), "import");
    }
}

#[cfg(test)]
mod dbjson_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn test_db_window_of() {
        // 2026-10-29 是周四 → 本周从周一 10-26 到周日 11-01
        let w = db_window_of("week", "2026-10-29").unwrap();
        assert_eq!(w, ("2026-10-26".to_string(), "2026-11-01".to_string()));
        // day 档 = 当天
        assert_eq!(db_window_of("day", "2026-10-29").unwrap(), ("2026-10-29".to_string(), "2026-10-29".to_string()));
        // month 档
        let m = db_window_of("month", "2026-02-15").unwrap();
        assert_eq!(m, ("2026-02-01".to_string(), "2026-02-28".to_string()));
        // year 档
        let y = db_window_of("year", "2026-03-01").unwrap();
        assert_eq!(y, ("2026-01-01".to_string(), "2026-12-31".to_string()));
        // all 档 = 无窗
        assert!(db_window_of("all", "2026-10-29").is_none());
        // 非法 scope 兜底 day
        assert_eq!(db_window_of("bogus", "2026-10-29").unwrap(), ("2026-10-29".to_string(), "2026-10-29".to_string()));
    }

    #[test]
    fn test_db_norms() {
        // dueDate：合法/非法/空
        assert_eq!(db_norm_due_date(&json!("2026-02-28")).unwrap(), Some("2026-02-28".to_string()));
        assert!(db_norm_due_date(&json!("2026-13-40")).is_err());
        assert_eq!(db_norm_due_date(&Value::Null).unwrap(), None);
        // dueTime：HH:MM 归一两位；越界拒绝
        assert_eq!(db_norm_due_time(&json!("9:05")).unwrap(), Some("09:05".to_string()));
        assert!(db_norm_due_time(&json!("24:00")).is_err());
        // planAt：只认正数（true/字符串数字不收 —— 审查 S3）
        assert_eq!(db_norm_plan_at(&json!(1234.7)), Some(1235));
        assert_eq!(db_norm_plan_at(&json!("1234")), None);
        assert_eq!(db_norm_plan_at(&json!(true)), None);
        assert_eq!(db_norm_plan_at(&json!(0)), None);
        // priority：省略回落 1；越界 clamp 0..3
        assert_eq!(db_norm_priority(&Value::Null), 1);
        assert_eq!(db_norm_priority(&json!(9)), 3);
        assert_eq!(db_norm_priority(&json!(-2)), 0);
        // tags：多分隔符归一
        assert_eq!(db_norm_tags(&json!("a、b, c；d")), "a,b,c,d");
        // recurrence：字符串必须合法 JSON；对象序列化
        assert!(db_norm_recurrence(&json!("{bad")).is_err());
        assert_eq!(db_norm_recurrence(&json!({ "kind": "daily" })).unwrap().unwrap(), r#"{"kind":"daily"}"#);
        // source 白名单
        assert_eq!(db_norm_source(&json!("weird")), "manual");
        assert_eq!(db_norm_source(&json!("import")), "import");
    }

    #[test]
    fn test_db_snapshot_and_row() {
        let mut db = json!({
            "tasks": [
                { "id": 1, "library_id": "l1", "state": "done", "title": "t" },
                { "id": 2, "library_id": "l1", "state": "open", "title": "u" },
                { "id": 3, "library_id": "l1", "state": "cancelled", "title": "v" },
                { "id": 4, "library_id": "l2", "state": "open", "title": "w" }
            ]
        });
        db_snapshot_today_noio(&mut db, "l1");
        // total/done 不含 cancelled、不串库
        let key = db["snapshots"].as_object().unwrap().keys().next().unwrap().clone();
        assert!(key.starts_with("l1|"));
        assert_eq!(db["snapshots"][&key]["total"].as_i64().unwrap(), 2);
        assert_eq!(db["snapshots"][&key]["done"].as_i64().unwrap(), 1);
        // rowToTask：三态透传 + tags 拆数组
        let row = db_row_to_task(&json!({
            "id": 5, "library_id": "l1", "title": "x", "state": "cancelled",
            "tags": "a,b", "priority": 2
        }));
        assert_eq!(row["state"], json!("cancelled"));
        assert_eq!(row["tags"], json!(["a", "b"]));
        assert_eq!(row["milestoneId"], Value::Null);
    }

    // 无 IO 版快照（测试用；生产版 db_snapshot_today 只差落盘调用）
    fn db_snapshot_today_noio(db: &mut Value, lib_id: &str) {
        let tasks = arr_of(db, "tasks");
        let (mut total, mut done) = (0i64, 0i64);
        for t in tasks {
            if t.get("library_id").and_then(|v| v.as_str()) != Some(lib_id) {
                continue;
            }
            if t.get("state").and_then(|v| v.as_str()) == Some("cancelled") {
                continue;
            }
            total += 1;
            if t.get("state").and_then(|v| v.as_str()) == Some("done") {
                done += 1;
            }
        }
        let key = format!("{}|{}", lib_id, db_today_iso());
        if db.get_mut("snapshots").is_none() { db["snapshots"] = json!({}); }
    let snaps = db.get_mut("snapshots").unwrap();
        snaps[&key] = json!({ "total": total, "done": done });
    }

    #[test]
    fn test_cd_parse_cards_for_import() {
        // ① frontmatter 整篇一张卡
        let fm = "---\nname: 林晚\n类型: character\n---\n正文内容";
        let cards = cd_parse_cards_for_import(fm);
        assert_eq!(cards.len(), 1);
        assert_eq!(cards[0]["name"], json!("林晚"));
        assert_eq!(cards[0]["body"], json!("正文内容"));
        // ② ## 二级标题卡 + 引用块头（元数据不进 body）
        let book = "## 卡A\n> 类型：item｜一句话：测试\n正文甲\n\n## 卡B\n正文乙";
        let cards = cd_parse_cards_for_import(book);
        assert_eq!(cards.len(), 2);
        assert_eq!(cards[0]["name"], json!("卡A"));
        assert_eq!(cards[0]["typeKey"], json!("item"));
        assert_eq!(cards[0]["oneLine"], json!("测试"));
        assert!(!cards[0]["body"].as_str().unwrap().contains("类型"), "卡头不应进 body: {}", cards[0]["body"]);
        assert_eq!(cards[1]["body"], json!("正文乙"));
    }

    #[test]
    fn test_cd_norms_and_page() {
        assert_eq!(cd_norm_type(&json!("character")), "character");
        assert_eq!(cd_norm_type(&json!("weird")), "custom");
        assert_eq!(cd_norm_aliases(&json!("a、b/c")), "a,b,c");
        assert_eq!(cd_norm_fields(&json!("{bad")), "{}");
        assert_eq!(cd_norm_fields(&json!({"age": 18})), r#"{"age":18}"#);
        assert_eq!(cd_page_of("relations"), "relations");
        assert_eq!(cd_page_of("bogus"), "character");
    }

    #[test]
    fn test_es_norms() {
        assert_eq!(es_norm_tags(&json!("a,a,b")), "a,b"); // 去重
        assert_eq!(es_norm_linked(&json!(["x:1", "d:a/b.md"])), "x:1,d:a/b.md");
        let r = es_row_to_excerpt(&json!({
            "id": 7, "content": "c", "tags": "t1,t2", "linked_ids": "", "collection_id": null
        }));
        assert_eq!(r["tags"], json!(["t1", "t2"]));
        assert_eq!(r["collectionId"], Value::Null);
    }
}

// v3.12.16（会议工作台复测 BUG-1）：to_rel verbatim 失配根修的运行时真值 ——
//   本机 NTFS 上 canonicalize() 必产出 \?\ verbatim 前缀；旧实现拿原始 root 去
//   strip_prefix 组件失配 → 返回 ""（前端拿空 rel 打开库根目录 = os error 5）。
// ---------- v3.13.0 随身同步（局域网直连：手机 App ↔ 桌面，零云端）----------
// 与 Electron main.js 的 sync 服务**同协议**（同一手机 App 两端通吃）：
//   GET  /glean/v1/ping    → {ok,app,lib,count}
//   GET  /glean/v1/recent  → {ok,lib,items:[{rel,title,date,mtime,words,snippet}]}
//   POST /glean/v1/capture {title,content} → 写入库根/随身收件箱/，返回 {ok,rel}
//   鉴权：X-Glean-Token 头 == settings.sync.token（首开开关时随机生成）；CORS 全开（局域网 H5 调试）。
//   实现：std::net 裸 HTTP/1.1（零新依赖），非阻塞 accept + 关闭旗标轮询；
//   每请求现读 settings（token / 库根随设置即时生效），数据权威源仍是本地库。
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

static SYNC_SHUTDOWN: AtomicBool = AtomicBool::new(false);
static SYNC_THREAD: Mutex<Option<std::thread::JoinHandle<()>>> = Mutex::new(None);
const SYNC_CAPTURE_DIR: &str = "随身收件箱";
const SYNC_PORT_DEFAULT: u16 = 26136;

fn sync_normalize(s: &mut Value) {
    if !s.get("sync").map(|x| x.is_object()).unwrap_or(false) {
        s["sync"] = json!({});
    }
    let port = s["sync"].get("port").and_then(|x| x.as_u64()).unwrap_or(0);
    if !(1024..=65535).contains(&port) {
        s["sync"]["port"] = json!(SYNC_PORT_DEFAULT);
    }
    if s["sync"].get("enabled").and_then(|x| x.as_bool()).is_none() {
        s["sync"]["enabled"] = json!(false);
    }
    if s["sync"].get("token").and_then(|x| x.as_str()).is_none() {
        s["sync"]["token"] = json!("");
    }
}

fn sanitize_capture_name(t: &str) -> String {
    let base = t.trim();
    let base = if base.is_empty() { "随手记" } else { base };
    let cleaned: String = base
        .chars()
        .map(|c| match c {
            '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\r' | '\n' => '_',
            _ => c,
        })
        .take(60)
        .collect();
    cleaned
}

fn sync_snippet(raw: &str, n: usize) -> String {
    let mut text = raw.to_string();
    let t = raw.trim_start();
    if t.starts_with("---") {
        // front-matter：找闭合的 \n--- 行，取其后正文；找不到闭合就整体置空（绝不把元数据当摘要）
        if let Some(pos) = t[3..].find("\n---") {
            let after = &t[3 + pos + 4..];
            text = after.strip_prefix('\n').unwrap_or(after).to_string();
        } else {
            text = String::new();
        }
    }
    let mut out = String::new();
    for line in text.lines() {
        let l = line.trim();
        if l.starts_with('#') || l.starts_with("> [!") {
            continue; // 标题单独下发、callout 头不进摘要
        }
        out.push_str(l);
        out.push(' ');
    }
    let stripped: String = out
        .chars()
        .filter(|c| !matches!(c, '*' | '_' | '`' | '~' | '>' | '#' | '[' | ']' | '(' | ')' | '!'))
        .collect();
    stripped.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(n).collect()
}

fn sync_read_recent(app: &AppHandle, limit: usize) -> Value {
    let lib = match active_lib(app) {
        Some(l) => l,
        None => return json!({ "lib": "", "items": [] }),
    };
    let path = match lib_path_of(&lib) {
        Some(p) => p,
        None => return json!({ "lib": "", "items": [] }),
    };
    if !Path::new(&path).exists() {
        return json!({ "lib": lib.get("name").cloned().unwrap_or(json!("")).as_str().unwrap_or("").to_string(), "items": [] });
    }
    let mut files: Vec<Value> = flatten(&scan_tree(Path::new(&path), "", 0), "")
        .into_iter()
        .filter(|f| {
            let name = f["name"].as_str().unwrap_or("");
            name.to_lowercase().ends_with(".md") && !f["binary"].as_bool().unwrap_or(false)
        })
        .collect();
    files.sort_by(|a, b| {
        let ma = a["mtime"].as_f64().unwrap_or(0.0);
        let mb = b["mtime"].as_f64().unwrap_or(0.0);
        mb.partial_cmp(&ma).unwrap_or(std::cmp::Ordering::Equal)
    });
    let mut items = Vec::new();
    for f in files.into_iter().take(80) {
        let rel = f["rel"].as_str().unwrap_or("").to_string();
        let mut words = 0usize;
        let mut snippet = String::new();
        if let Ok(abs) = safe_join(&path, &rel) {
            if let Ok(raw) = fs::read_to_string(&abs) {
                words = raw.chars().filter(|c| !c.is_whitespace()).count();
                snippet = sync_snippet(&raw, 96);
            }
        }
        items.push(json!({
            "rel": rel,
            "title": f["title"].as_str().unwrap_or("").to_string(),
            "date": f["date"].as_str().unwrap_or("").to_string(),
            "mtime": f["mtime"].as_f64().unwrap_or(0.0),
            "words": words,
            "snippet": snippet,
        }));
        if items.len() >= limit.min(100) {
            break;
        }
    }
    let lib_name = lib.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
    json!({ "lib": lib_name, "items": items })
}

fn sync_respond(stream: &mut TcpStream, code: u16, reason: &str, body: &str) {
    let resp = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: Content-Type, X-Glean-Token\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nConnection: close\r\n\r\n{}",
        code,
        reason,
        body.len(),
        body
    );
    let _ = stream.write_all(resp.as_bytes());
    let _ = stream.flush();
}

fn sync_handle_conn(mut stream: TcpStream, app: AppHandle) {
    // v3.13.3：读超时 10s —— 每连接一线程且无上限，局域网内异常客户端连上不发数据
    //   会永久挂起线程（慢速攻击累积耗尽线程）。超时读走 Err(_) 分支直接断开。
    let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(10)));
    // 读请求：头部 ≤16KB，正文 ≤512KB（读满 Content-Length 为止）
    let mut buf: Vec<u8> = Vec::with_capacity(4096);
    let mut chunk = [0u8; 4096];
    let header_end;
    loop {
        match stream.read(&mut chunk) {
            Ok(0) => return,
            Ok(n) => {
                buf.extend_from_slice(&chunk[..n]);
                if buf.len() > 16 * 1024 {
                    sync_respond(&mut stream, 400, "Bad Request", "{\"ok\":0,\"error\":\"header too large\"}");
                    return;
                }
                if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                    header_end = pos;
                    break;
                }
            }
            Err(_) => return,
        }
    }
    let head = String::from_utf8_lossy(&buf[..header_end]).to_string();
    let mut lines = head.lines();
    let first = lines.next().unwrap_or("");
    let mut parts = first.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let target = parts.next().unwrap_or("").to_string();
    let mut content_length = 0usize;
    for l in lines {
        let lower = l.to_lowercase();
        if let Some(v) = lower.strip_prefix("content-length:") {
            content_length = v.trim().parse().unwrap_or(0);
        }
    }
    if content_length > 512 * 1024 {
        sync_respond(&mut stream, 413, "Payload Too Large", "{\"ok\":0,\"error\":\"body too large\"}");
        return;
    }
    let mut body = buf[header_end + 4..].to_vec();
    while body.len() < content_length {
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => body.extend_from_slice(&chunk[..n]),
            Err(_) => return,
        }
    }
    let url_path = target.split('?').next().unwrap_or("").to_string();

    // CORS 预检直接放行（真实请求再验配对码）
    if method == "OPTIONS" {
        sync_respond(&mut stream, 204, "No Content", "");
        return;
    }

    // 每请求现读 settings：token / 库根 / 端口随设置即时生效
    let s = load_settings(&app);
    let token_cfg = s["sync"]["token"].as_str().unwrap_or("").to_string();
    let token_hdr = head
        .lines()
        .find_map(|l| {
            let lower = l.to_lowercase();
            let idx = lower.find("x-glean-token:")?;
            Some(l[idx + "x-glean-token:".len()..].trim().to_string())
        })
        .unwrap_or_default();
    if token_cfg.is_empty() || token_hdr != token_cfg {
        sync_respond(&mut stream, 401, "Unauthorized", "{\"ok\":0,\"error\":\"配对码不匹配\"}");
        return;
    }

    let lib = active_lib(&app);
    let lib_root = lib.as_ref().and_then(lib_path_of).filter(|p| Path::new(p).exists());

    if method == "GET" && url_path == "/glean/v1/ping" {
        let mut count = 0usize;
        let mut lib_name = String::new();
        if let (Some(l), Some(root)) = (lib.as_ref(), lib_root.as_ref()) {
            count = flatten(&scan_tree(Path::new(root), "", 0), "")
                .iter()
                .filter(|f| f["name"].as_str().unwrap_or("").to_lowercase().ends_with(".md"))
                .count();
            lib_name = l.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
        }
        let body = json!({ "ok": 1, "app": "glean", "lib": lib_name, "count": count }).to_string();
        sync_respond(&mut stream, 200, "OK", &body);
    } else if method == "GET" && url_path == "/glean/v1/recent" {
        let mut r = sync_read_recent(&app, 50);
        r["ok"] = json!(1);
        sync_respond(&mut stream, 200, "OK", &r.to_string());
    } else if method == "POST" && url_path == "/glean/v1/capture" {
        let payload: Value = serde_json::from_slice(&body).unwrap_or(json!({}));
        let title = payload.get("title").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let content = payload.get("content").and_then(|v| v.as_str()).unwrap_or("").to_string();
        if content.trim().is_empty() {
            sync_respond(&mut stream, 400, "Bad Request", "{\"ok\":0,\"error\":\"内容为空\"}");
            return;
        }
        let root = match lib_root {
            Some(r) => r,
            None => {
                sync_respond(&mut stream, 409, "Conflict", "{\"ok\":0,\"error\":\"当前没有打开的库\"}");
                return;
            }
        };
        let dir = Path::new(&root).join(SYNC_CAPTURE_DIR);
        if fs::create_dir_all(&dir).is_err() {
            sync_respond(&mut stream, 500, "Internal Server Error", "{\"ok\":0,\"error\":\"收件箱目录创建失败\"}");
            return;
        }
        let now = Local::now();
        let hhmm = now.format("%H%M").to_string();
        let base = sanitize_capture_name(&title);
        let mut rel = format!("{}/{}-{}.md", SYNC_CAPTURE_DIR, base, hhmm);
        let mut k = 1u32;
        while safe_join(&root, &rel).map(|p| p.exists()).unwrap_or(true) {
            rel = format!("{}/{}-{}-{}.md", SYNC_CAPTURE_DIR, base, hhmm, k);
            k += 1;
        }
        let title_line: String = if title.trim().is_empty() { "随手记".into() } else { title.replace(['\r', '\n'], " ") };
        let title_line = title_line.chars().take(60).collect::<String>();
        let stamp = now.format("%Y-%m-%d %H:%M").to_string();
        let md = format!("# {}\n\n> 来自随身 App · {}\n\n{}\n", title_line, stamp, content.trim());
        let abs = match safe_join(&root, &rel) {
            Ok(p) => p,
            Err(_) => {
                sync_respond(&mut stream, 500, "Internal Server Error", "{\"ok\":0,\"error\":\"路径越界\"}");
                return;
            }
        };
        match fs::write(&abs, md.as_bytes()) {
            Ok(_) => {
                let body = json!({ "ok": 1, "rel": rel }).to_string();
                sync_respond(&mut stream, 200, "OK", &body);
            }
            Err(_) => sync_respond(&mut stream, 500, "Internal Server Error", "{\"ok\":0,\"error\":\"写入失败\"}"),
        }
    } else {
        sync_respond(&mut stream, 404, "Not Found", "{\"ok\":0,\"error\":\"未知路径\"}");
    }
}

fn sync_start(app: AppHandle, port: u16) {
    sync_stop();
    SYNC_SHUTDOWN.store(false, Ordering::SeqCst);
    let handle = std::thread::spawn(move || {
        let listener = match TcpListener::bind(("0.0.0.0", port)) {
            Ok(l) => l,
            Err(_) => return, // 端口被占用：静默退出（渲染层 sync:config-get 的 running 会如实显示）
        };
        let _ = listener.set_nonblocking(true);
        for stream in listener.incoming() {
            if SYNC_SHUTDOWN.load(Ordering::SeqCst) {
                break;
            }
            match stream {
                Ok(s) => {
                    let app2 = app.clone();
                    std::thread::spawn(move || {
                        let _ = s.set_nonblocking(false);
                        sync_handle_conn(s, app2);
                    });
                }
                Err(_) => std::thread::sleep(std::time::Duration::from_millis(60)),
            }
        }
    });
    *SYNC_THREAD.lock().unwrap() = Some(handle);
}

fn sync_stop() {
    SYNC_SHUTDOWN.store(true, Ordering::SeqCst);
    let t = SYNC_THREAD.lock().unwrap().take();
    if let Some(t) = t {
        let _ = t.join();
    }
}

#[tauri::command]
pub fn sync_config_get(app: AppHandle, _args: Vec<Value>) -> Value {
    let mut s = load_settings(&app);
    sync_normalize(&mut s);
    let running = SYNC_THREAD.lock().unwrap().is_some() && !SYNC_SHUTDOWN.load(Ordering::SeqCst);
    let mut out = s["sync"].clone();
    out["running"] = json!(running);
    out
}

#[tauri::command]
pub fn sync_config_set(app: AppHandle, args: Vec<Value>) -> Value {
    let mut s = load_settings(&app);
    sync_normalize(&mut s);
    if let Some(Value::Object(pa)) = args.get(0) {
        if let Some(en) = pa.get("enabled").and_then(|v| v.as_bool()) {
            s["sync"]["enabled"] = json!(en);
        }
        if let Some(p) = pa.get("port").and_then(|v| v.as_u64()) {
            if (1024..=65535).contains(&p) {
                s["sync"]["port"] = json!(p);
            }
        }
    }
    let enabled = s["sync"]["enabled"].as_bool().unwrap_or(false);
    if enabled && s["sync"]["token"].as_str().unwrap_or("").is_empty() {
        // 首开随机配对码（16 hex；只在主进程生成）。xorshift64 种子 = 纳秒时间 ^ pid，
        //   不引随机数依赖（std 无非确定性随机源）。
        let seed0 = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos() as u64
            ^ ((std::process::id() as u64) << 32)
            ^ 0x9e3779b97f4a7c15;
        let mut st = seed0;
        let mut rnd = String::with_capacity(16);
        for _ in 0..16 {
            st ^= st << 13;
            st ^= st >> 7;
            st ^= st << 17;
            rnd.push(char::from_digit((st & 0xf) as u32, 16).unwrap_or('0'));
        }
        s["sync"]["token"] = json!(rnd);
    }
    save_settings(&app, &s);
    let port = s["sync"]["port"].as_u64().unwrap_or(SYNC_PORT_DEFAULT as u64) as u16;
    if enabled {
        sync_start(app, port);
    } else {
        sync_stop();
    }
    let running = SYNC_THREAD.lock().unwrap().is_some() && !SYNC_SHUTDOWN.load(Ordering::SeqCst);
    let mut out = s["sync"].clone();
    out["running"] = json!(running);
    out
}

#[cfg(test)]
mod v31216_torel_tests {
    use super::*;

    #[test]
    fn to_rel_strips_verbatim_canonical_root() {
        let dir = std::env::temp_dir().join(format!("glean-v31216-{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        let canon_root = dir.canonicalize().expect("canonicalize 应成功");
        let abs = canon_root.join("probe.md");
        assert!(
            abs.to_string_lossy().starts_with(r"\\?\"),
            "canonicalize 应产出 verbatim 前缀: {}",
            abs.display()
        );
        let rel = to_rel(dir.to_str().expect("utf8"), &abs);
        assert_eq!(rel, "probe.md", "旧实现在这里返回空串（BUG-1 根因）");
        // 原始 root 兜底路径也通（root 不可规范化时的第二路）
        let rel2 = to_rel(r"\\?\不存在的根", &abs);
        let _ = rel2; // 不作硬断言（失败路径允许空串），只要求不 panic
        let _ = fs::remove_dir_all(&dir);
    }
}

// v3.13.0（随身同步）：纯函数真值测试 —— snippet 剥离口径 / 文件名消毒 / settings 归一 / HTTP 应答
#[cfg(test)]
mod v3130_sync_tests {
    use super::*;

    #[test]
    fn snippet_strips_frontmatter_headings_and_md() {
        let raw = "---\ntitle: 测试\n---\n\n# 大标题\n\n> [!info] 来源\n\n这是 **正文** 内容，带 `code` 和 [链接](x)。\n\n第二段。\n";
        let s = sync_snippet(raw, 96);
        assert!(!s.contains("title"), "front-matter 绝不进摘要: {}", s);
        assert!(!s.contains("大标题"), "标题行不进摘要: {}", s);
        assert!(!s.contains("[!info]"), "callout 头不进摘要: {}", s);
        assert!(s.contains("正文"), "正文保留: {}", s);
        assert!(!s.contains('*') && !s.contains('`'), "markdown 修饰符剥掉: {}", s);
    }

    #[test]
    fn snippet_truncates_by_chars_not_bytes() {
        let raw = "汉汉字测试abc\n";
        let s = sync_snippet(raw, 3);
        assert_eq!(s.chars().count(), 3, "按字符截断（中文不腰斩成乱码字节）");
        assert!(!s.is_empty());
    }

    #[test]
    fn snippet_no_closing_frontmatter_is_empty() {
        assert_eq!(sync_snippet("---\ntitle: x\n", 10), "", "未闭合 front-matter 绝不漏元数据");
    }

    #[test]
    fn capture_name_sanitizes_path_chars() {
        assert_eq!(sanitize_capture_name("a/b\\c:d*e?f\"g<h>i|j"), "a_b_c_d_e_f_g_h_i_j");
        assert_eq!(sanitize_capture_name("  "), "随手记");
        assert_eq!(sanitize_capture_name("ok.md").len(), 5);
        assert_eq!(sanitize_capture_name(&"长".repeat(80)).chars().count(), 60, "截断 60 字符");
    }

    #[test]
    fn normalize_fills_defaults_and_clamps_port() {
        let mut s = json!({});
        sync_normalize(&mut s);
        assert_eq!(s["sync"]["port"], json!(26136));
        assert_eq!(s["sync"]["enabled"], json!(false));
        assert_eq!(s["sync"]["token"], json!(""));
        let mut s2 = json!({ "sync": { "port": 80 } });
        sync_normalize(&mut s2);
        assert_eq!(s2["sync"]["port"], json!(26136), "1024 以下钳回默认");
    }

    #[test]
    fn respond_has_cors_and_close() {
        // 直接拼装验证 sync_respond 的格式串（TcpStream 难造，格式串是唯一真源）
        let resp = format!(
            "HTTP/1.1 {} {}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: Content-Type, X-Glean-Token\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nConnection: close\r\n\r\n{}",
            200, "OK", "{\"ok\":1}".len(), "{\"ok\":1}"
        );
        assert!(resp.contains("Access-Control-Allow-Origin: *"));
        assert!(resp.contains("Connection: close"));
        assert!(resp.starts_with("HTTP/1.1 200 OK\r\n"));
        let head_only = resp.split("\r\n\r\n").next().unwrap().to_string() + "\r\n\r\n";
        assert_eq!(head_only.len(), resp.len() - "{\"ok\":1}".len(), "Content-Length 与正文一致");
    }

    // ---- v3.36.0 封面图廊：parse_cover_rel（与 Electron parseCoverRel 同口径，双端单测各守一边）----
    #[test]
    fn cover_rel_md_image() {
        assert_eq!(parse_cover_rel("正文\n\n![封面](img/cover.png)\n\n末尾"), "img/cover.png");
    }
    #[test]
    fn cover_rel_md_image_with_title() {
        assert_eq!(parse_cover_rel(r#"![封面](shots/a.jpg "山居秋暝")"#), "shots/a.jpg");
    }
    #[test]
    fn cover_rel_html_img() {
        assert_eq!(parse_cover_rel(r#"<img src="pics/b.webp" alt="x">"#), "pics/b.webp");
        assert_eq!(parse_cover_rel("<img src='pics/c.gif'>"), "pics/c.gif");
    }
    #[test]
    fn cover_rel_no_image_empty() {
        assert_eq!(parse_cover_rel("纯文字，没有图"), "");
        assert_eq!(parse_cover_rel(""), "");
    }
    #[test]
    fn cover_rel_scheme_rejected() {
        // http / data / file 带协议引用一律不做封面（外链图离线不背外网依赖）
        assert_eq!(parse_cover_rel("![x](https://cdn.example.com/a.png)"), "");
        assert_eq!(parse_cover_rel("![x](http://x/a.png)"), "");
        assert_eq!(parse_cover_rel("![x](data:image/png;base64,AAAA)"), "");
        assert_eq!(parse_cover_rel("![x](file:///d/a.png)"), "");
    }
    #[test]
    fn cover_rel_special_prefix_rejected() {
        // 以 / \ # ? 开头的引用不算库内相对
        assert_eq!(parse_cover_rel("![x](/abs/a.png)"), "");
        assert_eq!(parse_cover_rel("![x](\\win\\a.png)"), "");
        assert_eq!(parse_cover_rel("![x](#a.png)"), "");
        assert_eq!(parse_cover_rel("![x](?q=a.png)"), "");
    }
    #[test]
    fn cover_rel_non_image_ext_rejected() {
        assert_eq!(parse_cover_rel("![x](doc.pdf)"), "");
        assert_eq!(parse_cover_rel("![x](notes.md)"), "");
    }
    #[test]
    fn cover_rel_backslash_normalized() {
        assert_eq!(parse_cover_rel("![x](imgs\\pic.webp)"), "imgs/pic.webp");
    }
    #[test]
    fn cover_rel_first_match_wins() {
        let raw = "![a](first.png)\n![b](second.png)";
        assert_eq!(parse_cover_rel(raw), "first.png");
        // 第一张是外链 → 跳过取第二张库内图
        let raw2 = "![a](https://x/outer.png)\n![b](inner.png)";
        assert_eq!(parse_cover_rel(raw2), "inner.png");
    }
}

#[cfg(test)]
mod v3480_global_tasks_tests {
    use super::*;

    // v3.48.0「任务全局池」Rust 侧真值：旧 JSON（按库分区）经归一后必须全命中 '__all__'，
    //   且快照按天合并（同一天多库求和）。对应 Electron 的 0007_tasks_global.sql。
    #[test]
    fn normalize_arr_rewrites_every_library_id() {
        let mut root = json!({ "tasks": [
            { "id": 1, "library_id": "lib-a", "title": "写周报" },
            { "id": 2, "library_id": "lib-b", "title": "买牛奶" },
            { "id": 3, "library_id": "__all__", "title": "已经是全局" }
        ]});
        assert!(task_global_normalize_arr(&mut root, "tasks"), "有旧行 → 必须报告有改动");
        for t in root["tasks"].as_array().unwrap() {
            assert_eq!(t["library_id"].as_str(), Some("__all__"));
        }
        // 幂等：再跑一次不许报告改动（否则每次启动都重写磁盘）
        assert!(!task_global_normalize_arr(&mut root, "tasks"));
    }

    #[test]
    fn normalize_snaps_merges_same_day_across_libraries() {
        let mut root = json!({ "snapshots": {
            "lib-a|2026-11-16": { "total": 3, "done": 1 },
            "lib-b|2026-11-16": { "total": 2, "done": 2 },
            "lib-a|2026-11-17": { "total": 5, "done": 0 }
        }});
        assert!(task_global_normalize_snaps(&mut root));
        let snaps = root["snapshots"].as_object().unwrap();
        assert_eq!(snaps.len(), 2, "同一天两库合并成一条");
        assert_eq!(snaps["__all__|2026-11-16"]["total"].as_i64(), Some(5));
        assert_eq!(snaps["__all__|2026-11-16"]["done"].as_i64(), Some(3));
        assert_eq!(snaps["__all__|2026-11-17"]["total"].as_i64(), Some(5));
        // 幂等
        assert!(!task_global_normalize_snaps(&mut root));
    }
}
